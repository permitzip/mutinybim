/** @jest-environment node */
// Batch 17: tests that kill the exit-family mutants that survived the mutation sweep (VERIFICATION.md, Batch 17).
// Made-up doors and tables only.
import { runPackLint } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { egressDirection, EGRESS_DIRECTION_KEY, occupantLoad, OCCUPANT_LOAD_KEY } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const opening = (values: Record<string, unknown>) => ({ id: "D-1", kind: "opening", openingType: "door", values }) as unknown as BimElement;

describe("occupantLoad: only a positive finite number reads", () => {
  it.each([
    ["missing", undefined, { s: "unset" }],
    ["null", null, { s: "unset" }],
    ["blank text", "", { s: "unset" }],
    ["60", 60, { s: "ok", occupants: 60 }],
    ["0.5", 0.5, { s: "ok", occupants: 0.5 }],
    ["0", 0, { s: "bad", raw: "0" }],
    ["a negative number", -5, { s: "bad", raw: "-5" }],
    ["infinity", Infinity, { s: "bad", raw: "Infinity" }],
    ["a number written as text", "12", { s: "bad", raw: "12" }],
  ])("%s", (_label, v, want) => {
    expect(occupantLoad(opening(v === undefined ? {} : { [OCCUPANT_LOAD_KEY]: v }))).toEqual(want);
  });
});

describe("egressDirection: blank is unset, anything but INWARD or OUTWARD doesn't read", () => {
  it.each([
    ["missing", undefined, { s: "unset" }],
    ["null", null, { s: "unset" }],
    ["blank text", "   ", { s: "unset" }],
    ["inward, any case and padding", " inward ", { s: "ok", dir: "INWARD" }],
    ["OUTWARD", "OUTWARD", { s: "ok", dir: "OUTWARD" }],
    ["a number", 7, { s: "bad", raw: "7" }],
    ["true", true, { s: "bad", raw: "true" }],
  ])("%s", (_label, v, want) => {
    expect(egressDirection(opening(v === undefined ? {} : { [EGRESS_DIRECTION_KEY]: v }))).toEqual(want);
  });
});

describe("a stored exit table that doesn't read says where it went wrong", () => {
  /** D-1, an exit door for 60 people, with the test table saved; the stored record is then damaged by hand. */
  function damaged(change: Record<string, unknown>): ModelState {
    const m = apply(set, emptyModel("b17-exit-stored"), [
      level,
      saveExitTable(),
      wall("W-1", 0),
      door("D-1", "W-1", {}, 900),
      setValues(["D-1"], { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.egress_direction": "INWARD", "openings.occupant_load": 60 }),
    ]);
    const rec = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === "openings.egress_table")!;
    return withElement(m, { ...rec, entry: { ...(rec as { entry: object }).entry, ...change } } as BimElement);
  }
  const messages = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule === "openings.exit_not_checked").map((f) => f.message);

  it("a field of the wrong type is named by its path, and a name that isn't text falls back to the id", () => {
    expect(messages(damaged({ name: 42 }))).toStrictEqual([expect.stringMatching(/^D-1: exit door not checked; exit table test-only-exit-table: it can't be read \(name: [^)]+\)\.$/)]);
  });

  it("a field the table doesn't have sits at the top, so no path is printed", () => {
    expect(messages(damaged({ colour: "red" }))).toStrictEqual([`D-1: exit door not checked; exit table Test-only exit table: it can't be read (Unrecognized key: "colour").`]);
  });

  it("the undamaged table reads (the fixture is sound)", () => {
    expect(messages(damaged({ name: TEST_EXIT_TABLE.name }))).toStrictEqual([]);
  });
});
