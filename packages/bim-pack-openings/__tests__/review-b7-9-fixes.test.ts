/** @jest-environment node */
// Batch 11: the builder's own tests for the fixes to the batch 7–9 verify pass (REVIEW-OPENINGS-B7-9.md). The
// reviewer's own red cases are in astra-batches-7-9.test.ts. All values are made up and match no code.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { evaluateFormSchedule, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { HARDWARE_SET_FORM, RULE_IDS, exitRow } from "../src";
import { TEST_EXIT_TABLE, saveExitTable, withDeduction } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, wall, withElement } from "./helpers/model";

const set = openingsSet();
const empty = emptyModel("openings-review-b7-9");
const metric: ModelState = { ...empty, settings: { ...empty.settings, unitSystem: "metric" } };

describe("medium (batches 7 and 9): the form never shows an unreadable stored value as a valid choice", () => {
  const heads = HARDWARE_SET_FORM.template!.body.columns.map((c) => c.heading);
  const withSet = apply(set, empty, [saveSet("S", { closingLeaves: "each_leaf", mechanicalLock: "one_operation" })]);
  /** The form's cell under `heading` for set S with `fields` written over its stored entry by hand. */
  const cell = (heading: string, fields: Record<string, unknown> = {}, drop: readonly string[] = []) => {
    const rec = Object.values(withSet.elements).find((el) => el.kind === "service_catalog");
    if (rec?.kind !== "service_catalog") throw new Error("no stored set");
    const entry: Record<string, unknown> = { ...rec.entry, ...fields };
    for (const k of drop) delete entry[k];
    const m = withElement(withSet, { ...rec, entry } as BimElement);
    return withPackSet(set, () => evaluateFormSchedule(m, { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! })).grid.rows[0]![heads.indexOf(heading)];
  };

  it.each([
    ["CLOSING LEAVES", "closingLeaves", "each_leaf", ""],
    ["MECHANICAL LOCK", "mechanicalLock", "one_operation", "none"],
  ] as const)("%s: valid, stray space, null and absent all read differently", (heading, key, valid, absent) => {
    expect([
      cell(heading),
      cell(heading, { [key]: `${valid} ` }),
      cell(heading, { [key]: null }),
      cell(heading, {}, [key]),
    ]).toStrictEqual([valid, `invalid ("${valid} ")`, "unreadable (null)", absent]);
  });

  it("the same helper serves every choice column: a stray space on latching is marked too", () => {
    expect(cell("LATCHING", { latching: "positive_latch " })).toBe('invalid ("positive_latch ")');
  });
});

describe("medium (batch 8): the exit row doesn't depend on the order of the rows", () => {
  const rows = [[35, 888, 1, 0], [35.0000008, 888, 1, 50], [35.0000016, 888, 1, 0]];
  const permutations = (xs: number[][]): number[][][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  const model = (ordered: number[][]) => apply(set, metric, [level, wall("W", 0), saveExitTable({ ...withDeduction(), rows: ordered }), door("D", "W", { "openings.occupant_load": 60, "openings.egress_direction": "INWARD" }, 900)]);

  it("thresholds compare exactly (batch 10), so every order picks the row from 35.0000016", () => {
    const picked = permutations(rows).map((p) => withPackSet(set, () => exitRow(model(p).elements, 60)));
    for (const row of picked) expect(row.s === "ok" && row.deductionMm).toBe(0);
  });

  it("every order gives the same findings", () => {
    const results = permutations(rows).map((p) => runPackLint(model(p), set).filter((f) => f.rule.startsWith("openings.exit_")).map((f) => f.rule));
    expect(new Set(results.map((r) => r.join(","))).size).toBe(1);
  });
});

describe("medium (batch 8): the width message shows the shortfall, never \"888 mm clear, under the 888 mm\"", () => {
  const widthMessage = (widthMm: number, table: Record<string, unknown> = withDeduction(), base = metric) =>
    runPackLint(apply(set, base, [level, wall("W", 0), saveExitTable(table), door("D", "W", { "openings.occupant_load": 60, "openings.egress_direction": "INWARD" }, widthMm)]), set)
      .filter((f) => f.rule === RULE_IDS.exitClearWidth)
      .map((f) => f.message);

  it("a measured width rounds down, the minimum rounds up, and the shortfall is given finely", () => {
    expect(widthMessage(924.9)).toStrictEqual(["D: 887 mm clear (924 mm wide, less 37 mm), 0.1 mm short of the 888 mm that 60 occupants need (Test-only exit table)."]);
  });

  it("a shortfall too small to show reads as just short", () => {
    expect(widthMessage(924.97)).toStrictEqual(["D: 887 mm clear (924 mm wide, less 37 mm), just short of the 888 mm that 60 occupants need (Test-only exit table)."]);
  });

  it("without a deduction column, the nominal width and the shortfall", () => {
    expect(widthMessage(800, TEST_EXIT_TABLE)).toStrictEqual([
      "D: 800 mm wide, 88 mm short of the 888 mm that 60 occupants need (Test-only exit table).",
    ]);
  });

  it("at exactly the minimum, no finding", () => {
    expect(widthMessage(925)).toStrictEqual([]);
  });

  it("in feet and inches the same: rounded to 1/16\" the safe ways (the deduction up), a sub-step shortfall in decimal inches", () => {
    expect(widthMessage(924.9, withDeduction(), empty)).toStrictEqual([
      "D: 2'-10 15/16\" clear (3'-0 3/8\" wide, less 0'-1 1/2\"), 0.004\" short of the 2'-11\" that 60 occupants need (Test-only exit table).",
    ]);
    expect(widthMessage(800, TEST_EXIT_TABLE, empty)).toStrictEqual(["D: 2'-7 7/16\" wide, 0'-3 1/2\" short of the 2'-11\" that 60 occupants need (Test-only exit table)."]);
  });

  it("with a 40-character mark the shortfall still shows whole before the message cap", () => {
    const m = apply(set, metric, [level, wall("W", 0), saveExitTable(withDeduction()), door("D", "W", { "openings.occupant_load": 60, "openings.egress_direction": "INWARD" }, 924.9)]);
    const named = withElement(m, { ...m.elements["D"]!, mark: "M".repeat(40) } as BimElement);
    expect(runPackLint(named, set).filter((f) => f.rule === RULE_IDS.exitClearWidth).map((f) => f.message)).toStrictEqual([
      `${"M".repeat(40)}: 887 mm clear (924 mm wide, less 37 mm), 0.1 mm short of the 888 mm that 60 occupants need (Test-only exit table).`,
    ]);
  });
});

describe("low (batch 9): with 40-character ids, a closing message still says what the set does", () => {
  const id = "S".repeat(40);
  /** Door D marked with 40 Ds, in a 1-1/2-hour wall (the longest made-up rating wording here), with set `id`. */
  const closing = (fields: Parameters<typeof saveSet>[1], operation = "DOUBLE_DOOR_SINGLE_SWING") => {
    const m = apply(set, empty, [
      level,
      wall("W", 0, { values: { "arch.fire_resistance": 1.5 } }),
      saveSet(id, fields),
      { ...door("D", "W", { "architecture.door_operation": operation, "openings.hardware_set": id }), mark: "D".repeat(40) },
    ]);
    // Batch 13 (P5 F1): the closer, the latching and the leaves are three rules now.
    return runPackLint(m, set).filter((f) => [RULE_IDS.closer, RULE_IDS.latching, RULE_IDS.leafClosing, RULE_IDS.holdOpen].includes(f.rule as never));
  };

  it.each([
    ["the pair's active leaf only", { closingLeaves: "active_leaf_only", pairHardware: "coordinator" }, "only the pair's active leaf closes (hardware set "],
    ["no closer", { closingDevice: "none", pairHardware: "coordinator" }, "no closer (hardware set "],
    ["no latching", { latching: "none", pairHardware: "coordinator" }, "no latching (hardware set "],
    ["a mechanical hold-open", { holdOpen: "mechanical", pairHardware: "coordinator" }, "mechanical hold-open (hardware set "],
  ] as const)("%s: the observation and the whole set id come before anything the cap can cut", (_what, fields, observed) => {
    const hits = closing(fields);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.message.startsWith(`${"D".repeat(40)}: ${observed}${id}); a door in a `)).toBe(true);
  });
});

describe("Sol's review (batch 8): the displayed width arithmetic never reads as a pass, and the zero floor says why", () => {
  const widthMessage = (widthMm: number, table: Record<string, unknown>, base: ModelState = metric, mark?: string) => {
    const m = apply(set, base, [level, wall("W", 0), saveExitTable(table), door("D", "W", { "openings.occupant_load": 60, "openings.egress_direction": "INWARD" }, widthMm)]);
    const named = mark === undefined ? m : withElement(m, { ...m.elements["D"]!, mark } as BimElement);
    return runPackLint(named, set).filter((f) => f.rule === RULE_IDS.exitClearWidth).map((f) => f.message);
  };

  it("Sol's 12.4 mm deduction: the deduction rounds up, so 900 less 13 is the 887 shown", () => {
    expect(widthMessage(900, withDeduction([0, 12.4, 0]))).toStrictEqual(["D: 887 mm clear (900 mm wide, less 13 mm), 0.4 mm short of the 888 mm that 60 occupants need (Test-only exit table)."]);
  });

  it("a deduction equal to the width says so", () => {
    expect(widthMessage(900, withDeduction([900, 900, 900]))).toStrictEqual([
      "D: 0 mm clear (the 900 mm deduction equals the 900 mm width), 888 mm short of the 888 mm that 60 occupants need (Test-only exit table).",
    ]);
  });

  it("across fractional widths and deductions, shown width less shown deduction ≤ shown clear < shown minimum", () => {
    let checked = 0;
    for (const deduction of [0.3, 1.5, 12.4, 37, 37.6, 44.9]) {
      for (let width = 880; width < 935; width += 0.37) {
        for (const msg of widthMessage(width, withDeduction([0, deduction, 0]))) {
          const m = /^D: (\d+) mm clear \((\d+) mm wide, less (\d+) mm\), .* of the (\d+) mm that /.exec(msg);
          if (!m) throw new Error(`unexpected message: ${msg}`);
          const [clear, wide, less, min] = m.slice(1).map(Number) as [number, number, number, number];
          expect([wide - less <= clear, clear < min]).toStrictEqual([true, true]);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });

  it("worst case for the cap: a 40-character mark, feet and inches, the floor and a long table name keep the shortfall", () => {
    const table = { ...withDeduction([950, 950, 950]), name: "Synthetic exit table ".repeat(4).trim() };
    const [msg] = widthMessage(900, table, empty, "M".repeat(40));
    expect([msg!.length <= 160, msg!.includes("deduction exceeds the"), msg!.includes("short of the 2'-11\"")]).toStrictEqual([true, true, true]);
  });
});

describe("outcome first in every rule (batch 11): operation_mismatch with the longest ids", () => {
  const id = "S".repeat(40);
  const message = (operation: string, pairHardware: string) => {
    const m = apply(set, empty, [
      level,
      wall("W", 0),
      saveSet(id, { pairHardware }),
      { ...door("D", "W", { "architecture.door_operation": operation, "openings.hardware_set": id }, 1800), mark: "D".repeat(40) },
    ]);
    return runPackLint(m, set).filter((f) => f.rule === RULE_IDS.pairHardwareMissing || f.rule === RULE_IDS.pairHardwareOnSingle).map((f) => f.message);
  };

  it("a pair without pair hardware: the observation and the whole set id come first, before the 39-character operation", () => {
    const [msg] = message("DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_RIGHT", "none");
    expect(msg!.startsWith(`${"D".repeat(40)}: no pair hardware (hardware set ${id}) on a pair door (`)).toBe(true);
  });

  it("pair hardware on a single leaf: the same order; at these lengths only the operation is cut", () => {
    const [msg] = message("SINGLE_SWING_RIGHT", "vertical_rod_pair");
    expect([msg!.startsWith(`${"D".repeat(40)}: pair hardware vertical_rod_pair (hardware set ${id}) on a single-leaf door (`), msg!.length]).toStrictEqual([true, 160]);
  });
});
