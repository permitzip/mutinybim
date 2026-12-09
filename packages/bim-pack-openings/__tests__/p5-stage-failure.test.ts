/** @jest-environment node */
// Batch 13, P5 F2: when the model's current stage can't be read, a table that names its stages must not be taken as
// applying. The stage reader is made to throw here (fault injection, as in Pro's T2); the add-on is the only caller of
// this module path, so the kernel's own stage reads are unaffected. Made-up doors and tables only.
import { runPackLint } from "@permitzip/bim-pack";
import type { ModelState } from "@permitzip/bim-kernel";
import { currentStageIdOf } from "@permitzip/bim-kernel/lifecycle";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, setValues, wall } from "./helpers/model";

jest.mock("@permitzip/bim-kernel/lifecycle", () => {
  const actual = jest.requireActual("@permitzip/bim-kernel/lifecycle");
  return { ...actual, currentStageIdOf: jest.fn(actual.currentStageIdOf) };
});

const set = openingsSet();
const real = jest.requireActual("@permitzip/bim-kernel/lifecycle").currentStageIdOf as typeof currentStageIdOf;
const throwing = () => {
  throw new Error("unreadable stage plan");
};

afterEach(() => jest.mocked(currentStageIdOf).mockImplementation(real));

/** A 20 min door D-1 in a 1-hour wall (below the table's 0.6 h) that is also an exit door 800 mm wide (narrow). */
function model(stages?: readonly string[]): ModelState {
  const staged = stages ? { stages } : {};
  return apply(set, emptyModel("p5-stage-failure"), [
    level,
    saveTable({ ...TEST_RATING_TABLE, ...staged }),
    saveExitTable({ ...TEST_EXIT_TABLE, ...staged }),
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    { ...door("D-1", "W-1", {}, 800), side: 1 },
    setValues(["D-1"], { "architecture.door_operation": "SINGLE_SWING_LEFT", "arch.fire_rating": "20 min", "openings.egress_direction": "INWARD", "openings.occupant_load": 60 }),
  ]);
}

const found = (m: ModelState) =>
  runPackLint(m, set)
    .filter((f) => f.rule.startsWith("openings."))
    .map((f) => [f.rule, f.message])
    .sort((a, b) => a[0]!.localeCompare(b[0]!));

describe("a current stage that can't be read", () => {
  it("Pro's T2: with tables that name stages, both checks say why they didn't run", () => {
    const m = model(["build"]);
    jest.mocked(currentStageIdOf).mockImplementation(throwing);
    expect(found(m)).toStrictEqual([
      ["openings.exit_not_checked", "D-1: exit door not checked; the model's current stage can't be read, and a saved exit table names its stages."],
      ["openings.rating_not_checked", "D-1: fire rating not checked; the model's current stage can't be read, and a saved rating table names its stages."],
    ]);
  });

  it("with tables that name no stages, the stage doesn't matter and the checks run", () => {
    const m = model();
    jest.mocked(currentStageIdOf).mockImplementation(throwing);
    expect(found(m).map(([r]) => r)).toStrictEqual(["openings.door_rating_mismatch", "openings.exit_clear_width"]);
  });

  it("read as normal, a table staged for another stage is still off stage", () => {
    const m = model(["a-stage-this-model-is-not-at"]);
    expect(found(m).map(([r, msg]) => [r, /applies at stage/.test(msg!)])).toStrictEqual([
      ["openings.exit_not_checked", true],
      ["openings.rating_not_checked", true],
    ]);
  });
});
