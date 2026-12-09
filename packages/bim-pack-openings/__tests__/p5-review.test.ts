/** @jest-environment node */
// Batch 13: GPT Pro's P5 logic review of the rules (findings F1, F3, F4, F6 and F8; F2 is p5-stage-failure.test.ts).
// Each finding's witness from the review, made red first. Made-up doors, sets and tables in a synthetic fixture only.
import { runPackLint } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { EXIT_TABLE_SCHEMA, RATING_TABLE_SCHEMA } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall, withElement, type SetFields } from "./helpers/model";

const set = openingsSet();

const CLOSER = "openings.rated_door_closer";
const LATCHING = "openings.rated_door_latching";
const LEAF_CLOSING = "openings.rated_door_leaf_closing";
const RETIRED_CLOSING = "openings.rated_door_closing_latching";
const LOCK_OPERATION = "openings.egress_lock_operation";
const LOCK_KEY = "openings.egress_lock_key";
const OPERATION_NOT_CHECKED = "openings.door_operation_not_checked";

const lint = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings."));
const ofRule = (m: ModelState, rule: string) => lint(m).filter((f) => f.rule === rule);
const rules = (m: ModelState) => lint(m).map((f) => f.rule).sort();
/** The findings in `after` whose id `before` didn't have: what an acceptance made on `before` can't cover. */
const fresh = (before: ModelState, after: ModelState) => {
  const had = new Set(lint(before).map((f) => f.id));
  return lint(after).filter((f) => !had.has(f.id)).map((f) => f.rule).sort();
};

/** The element id of the saved catalog record of `type` whose own id is `id`. */
function recordId(m: ModelState, type: string, id: string): string {
  const el = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === type && Reflect.get(e.entry, "id") === id);
  if (!el) throw new Error(`no ${type} ${id}`);
  return el.id;
}

/** A copy of the model with the door's stored fields replaced by hand (states no command writes). */
function editDoor(m: ModelState, id: string, edit: (d: Record<string, unknown>) => void): ModelState {
  const d = structuredClone(m.elements[id]) as unknown as Record<string, unknown>;
  edit(d);
  return withElement(m, d as unknown as BimElement);
}

/** A copy of the model with a saved table's rows replaced by hand, past the save check. */
function editRows(m: ModelState, type: string, id: string, rows: unknown[][]): ModelState {
  const rec = recordId(m, type, id);
  const el = structuredClone(m.elements[rec]) as unknown as { entry: Record<string, unknown> };
  el.entry.rows = rows;
  return withElement(m, el as unknown as BimElement);
}

/** A 45 min pair D-1 in a 1-hour wall, with set `setId` (closer, positive latch and a coordinator unless `f` says otherwise). */
function ratedPair(f: SetFields = {}, setId = "HW-1", op = "DOUBLE_DOOR_SINGLE_SWING"): ModelState {
  return apply(set, emptyModel("p5-rated-pair"), [
    level,
    saveTable(),
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D-1", "W-1", { "architecture.door_operation": op, "arch.fire_rating": "45 min" }, 1800),
    saveSet(setId, { pairHardware: "coordinator", ...f }),
    setValues(["D-1"], { "openings.hardware_set": setId }),
  ]);
}

/** An unrated single exit door D-1 (load 60, swings with egress, `width` mm) with set `setId`. */
function exitDoor(f: SetFields = {}, o: { setId?: string; width?: number; load?: number; table?: Record<string, unknown>; op?: string } = {}): ModelState {
  const setId = o.setId ?? "HW-1";
  return apply(set, emptyModel("p5-exit-door"), [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", {}, o.width ?? 900), side: 1 },
    saveSet(setId, f),
    setValues(["D-1"], { "architecture.door_operation": o.op ?? "SINGLE_SWING_LEFT", "openings.egress_direction": "INWARD", "openings.occupant_load": o.load ?? 60, "openings.hardware_set": setId }),
    saveExitTable(o.table),
  ]);
}

describe("F1: a finding's id changes when its claim does, so an old acceptance can't cover a new defect", () => {
  it("each rated-door closing claim is a rule of its own; the combined rule is retired", () => {
    expect(rules(ratedPair({ closingDevice: "none" }))).toStrictEqual([CLOSER]);
    expect(rules(ratedPair({ latching: "none" }))).toStrictEqual([LATCHING]);
    expect(rules(ratedPair({ closingDevice: "none", latching: "none" }))).toStrictEqual([CLOSER, LATCHING]);
    expect(rules(ratedPair({ closingLeaves: "active_leaf_only" }))).toStrictEqual([LEAF_CLOSING]);
    expect(lint(ratedPair({ closingDevice: "none", latching: "none", closingLeaves: "active_leaf_only" })).some((f) => f.rule === RETIRED_CLOSING)).toBe(false);
  });

  it("Pro's closing case: the closer fixed but only the active leaf closing is a new finding, not the accepted one", () => {
    const before = ratedPair({ closingDevice: "none", closingLeaves: "each_leaf" });
    const after = ratedPair({ closingLeaves: "active_leaf_only" });
    expect(fresh(before, after)).toStrictEqual([LEAF_CLOSING]);
    // And no closer, then no latching instead: a new claim too.
    expect(fresh(ratedPair({ closingDevice: "none" }), ratedPair({ latching: "none" }))).toStrictEqual([LATCHING]);
  });

  it("Pro's T1: several operations, then a key, a tool or special knowledge, are two claims with two ids", () => {
    const several = exitDoor({ mechanicalLock: "several_operations" });
    const key = exitDoor({ mechanicalLock: "key_tool_or_knowledge" });
    expect(rules(several)).toStrictEqual([LOCK_OPERATION]);
    expect(rules(key)).toStrictEqual([LOCK_KEY]);
    expect(fresh(several, key)).toStrictEqual([LOCK_KEY]);
    expect(ofRule(key, LOCK_KEY)[0]?.message).toBe('D-1: once locked, can\'t be exited without a key, a tool or special knowledge, with or without power (hardware set HW-1).');
  });

  it("every finding about a hardware set names the set's record, so moving the door to another set gives new ids", () => {
    const defects: SetFields = { closingDevice: "none", latching: "none", holdOpen: "mechanical", pairHardware: "none", electrifiedLock: "fail_secure", egressSide: "held_when_locked", mechanicalLock: "key_tool_or_knowledge" };
    const build = (setId: string) =>
      apply(set, emptyModel("p5-set-switch"), [
        level,
        saveTable(),
        saveExitTable(),
        wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
        { ...door("D-1", "W-1", {}, 1800), side: 1 },
        saveSet(setId, defects),
        setValues(["D-1"], { "architecture.door_operation": "DOUBLE_DOOR_DOUBLE_SWING", "arch.fire_rating": "45 min", "openings.occupant_load": 60, "openings.hardware_set": setId }),
      ]);
    const a = build("HW-1");
    const b = build("HW-2");
    const SET_RULES = [CLOSER, LATCHING, "openings.rated_door_hold_open", "openings.pair_hardware_missing", "openings.egress_blocked", LOCK_KEY];
    for (const [m, id] of [[a, "HW-1"], [b, "HW-2"]] as const) {
      const found = lint(m).filter((f) => SET_RULES.includes(f.rule));
      expect(found.map((f) => f.rule).sort()).toStrictEqual([...SET_RULES].sort());
      for (const f of found) expect([f.rule, f.elementIds]).toStrictEqual([f.rule, ["D-1", recordId(m, "openings.hardware_set", id)].sort()]);
    }
    expect(fresh(a, b).filter((r) => SET_RULES.includes(r))).toStrictEqual([...SET_RULES].sort());
  });

  it("the handing, fail-safe and several-operations findings name the set's record too", () => {
    const handed = apply(set, emptyModel("p5-handing"), [level, wall("W-1", 0), door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT" }), saveSet("HW-1", { handed: "RH" }), setValues(["D-1"], { "openings.hardware_set": "HW-1" })]);
    const failSafe = exitDoor({ electrifiedLock: "fail_safe", egressSide: "held_when_locked" });
    const several = exitDoor({ mechanicalLock: "several_operations" });
    for (const [m, rule] of [[handed, "openings.hardware_handing_mismatch"], [failSafe, "openings.egress_held_fail_safe"], [several, LOCK_OPERATION]] as const) {
      const f = ofRule(m, rule);
      expect([rule, f.length, f[0]?.elementIds]).toStrictEqual([rule, 1, ["D-1", recordId(m, "openings.hardware_set", "HW-1")].sort()]);
    }
  });

  it("an exit or rating finding names the table it was checked against, so another table gives a new id", () => {
    const other = { ...TEST_EXIT_TABLE, id: "test-only-exit-table-2" };
    const narrowA = exitDoor({}, { width: 800 });
    const narrowB = exitDoor({}, { width: 800, table: other });
    expect(ofRule(narrowA, "openings.exit_clear_width")[0]?.elementIds).toStrictEqual(["D-1", recordId(narrowA, "openings.egress_table", "test-only-exit-table")].sort());
    expect(fresh(narrowA, narrowB)).toStrictEqual(["openings.exit_clear_width"]);
    const against = (table?: Record<string, unknown>) => apply(set, emptyModel("p5-swing"), [level, wall("W-1", 0), { ...door("D-1", "W-1", {}, 900), side: 1 }, setValues(["D-1"], { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.egress_direction": "OUTWARD", "openings.occupant_load": 60 }), saveExitTable(table)]);
    expect(fresh(against(), against(other))).toStrictEqual(["openings.exit_swing_direction"]);
    const rated = (table?: Record<string, unknown>) => apply(set, emptyModel("p5-rating"), [level, saveTable(table), wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }), door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "arch.fire_rating": "20 min" })]);
    const r = ofRule(rated(), "openings.door_rating_mismatch");
    expect(r[0]?.elementIds).toStrictEqual(["D-1", "W-1", recordId(rated(), "openings.rating_table", "test-only-rating-table")].sort());
    expect(fresh(rated(), rated({ ...TEST_RATING_TABLE, id: "test-only-rating-table-2" }))).toStrictEqual(["openings.door_rating_mismatch"]);
  });

  it("residual, held for the engine: a deeper shortfall against the same table and door keeps its id", () => {
    // The finding has no evidence fingerprint to change; see the README's "Accepting a finding" note.
    const a = ofRule(exitDoor({}, { width: 800 }), "openings.exit_clear_width");
    const b = ofRule(exitDoor({}, { width: 500 }), "openings.exit_clear_width");
    expect([a.length, b.length, a[0]?.id === b[0]?.id, a[0]?.message === b[0]?.message]).toStrictEqual([1, 1, true, false]);
  });
});

describe("F3: rating rows that match a wall agree, or not, whatever their order", () => {
  const ratedDoor = (mins: readonly number[], rating = "30 min") =>
    apply(set, emptyModel("p5-row-order"), [
      level,
      saveTable({ ...TEST_RATING_TABLE, rows: [...mins.map((n) => [1, n]), [2, 1.25]] }),
      wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
      door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "arch.fire_rating": rating }),
    ]);
  const outcome = (mins: readonly number[]) => lint(ratedDoor(mins)).map((f) => [f.rule, f.message]);

  it("Pro's T3: three rows spread wider than the tolerance disagree in every order", () => {
    const orders = [
      [0.5, 0.50000075, 0.5000015],
      [0.50000075, 0.5, 0.5000015],
      [0.5000015, 0.5, 0.50000075],
    ];
    for (const o of orders) expect(outcome(o)).toStrictEqual([["openings.rating_not_checked", "D-1: fire rating not checked; rating table Test-only rating table: rows for a 1 h wall disagree."]]);
  });

  it("two rows within the tolerance give one verdict in both orders, against the larger minimum", () => {
    const low = outcome([0.5000006, 0.5000014]);
    expect(outcome([0.5000014, 0.5000006])).toStrictEqual(low);
    expect(low.map(([r]) => r)).toStrictEqual(["openings.door_rating_mismatch"]);
  });

  it("an unreadable minimum in any matching row stops the check, not only in the first", () => {
    // Pro's witness: +0.0000001 and -0.0000001 h agree within the tolerance, so only the order decided readability.
    const m = editRows(ratedDoor([0.5]), "openings.rating_table", "test-only-rating-table", [[1, 0.0000001], [1, -0.0000001], [2, 1.25]]);
    const reversed = editRows(ratedDoor([0.5]), "openings.rating_table", "test-only-rating-table", [[1, -0.0000001], [1, 0.0000001], [2, 1.25]]);
    expect(rules(m)).toStrictEqual(["openings.rating_not_checked"]);
    expect(rules(reversed)).toStrictEqual(["openings.rating_not_checked"]);
  });
});

describe("F8: every row of a saved table is checked, not only the row a door uses", () => {
  it("the exit table refuses a negative width or a swing other than 0 or 1 in any row", () => {
    expect(EXIT_TABLE_SCHEMA.safeParse({ ...TEST_EXIT_TABLE, rows: [...TEST_EXIT_TABLE.rows, [500, -1, 1]] }).success).toBe(false);
    expect(EXIT_TABLE_SCHEMA.safeParse({ ...TEST_EXIT_TABLE, rows: [...TEST_EXIT_TABLE.rows, [500, 2000, 2]] }).success).toBe(false);
    expect(EXIT_TABLE_SCHEMA.safeParse(TEST_EXIT_TABLE).success).toBe(true);
  });

  it("the rating table refuses a minimum door rating that isn't a number of 0 or more in any row", () => {
    expect(RATING_TABLE_SCHEMA.safeParse({ ...TEST_RATING_TABLE, rows: [...TEST_RATING_TABLE.rows, [3, "x"]] }).success).toBe(false);
    expect(RATING_TABLE_SCHEMA.safeParse({ ...TEST_RATING_TABLE, rows: [...TEST_RATING_TABLE.rows, [3, -1]] }).success).toBe(false);
  });

  it("Pro's witness: a stored exit table with a bad row the door doesn't use stops the check at every load", () => {
    const rows = [[0, 900, 0], [100, -1, 2]];
    for (const load of [10, 100]) {
      const m = editRows(exitDoor({}, { load }), "openings.egress_table", "test-only-exit-table", rows);
      expect(rules(m)).toStrictEqual(["openings.exit_not_checked"]);
      expect(ofRule(m, "openings.exit_not_checked")[0]?.message).toMatch(/^D-1: exit door not checked; exit table Test-only exit table: it can't be read/);
    }
  });
});

describe("F4: a door operation that isn't text, or isn't one the add-on knows, is said, not passed", () => {
  const withOp = (m: ModelState, op: unknown) => editDoor(m, "D-1", (d) => ((d.values ??= {}) as Record<string, unknown>)["architecture.door_operation"] = op);
  const coordinated = (op: unknown) =>
    withOp(apply(set, emptyModel("p5-operation"), [level, wall("W-1", 0), door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT" }), saveSet("HW-1", { pairHardware: "coordinator" }), setValues(["D-1"], { "openings.hardware_set": "HW-1" })]), op);

  it.each([[42], [false], [{}], [[]]])("Pro's witness: operation %p isn't read as a single leaf", (op) => {
    const m = coordinated(op);
    expect(rules(m)).toStrictEqual([OPERATION_NOT_CHECKED]);
    expect(ofRule(m, OPERATION_NOT_CHECKED)[0]?.message).toMatch(/^D-1: pair hardware and leaf closing not checked; operation .* isn't text\.$/);
  });

  it("an operation the add-on doesn't know drops the leaf checks with a word, not silently", () => {
    const m = coordinated("USERDEFINED");
    expect(rules(m)).toStrictEqual([OPERATION_NOT_CHECKED]);
    expect(ofRule(m, OPERATION_NOT_CHECKED)[0]?.message).toBe('D-1: pair hardware and leaf closing not checked; operation "USERDEFINED" doesn\'t say how many leaves the door has.');
  });

  it("no operation is still a single swing, and a known one still checks", () => {
    expect(rules(coordinated(undefined))).toStrictEqual(["openings.pair_hardware_on_single_leaf"]);
    expect(rules(coordinated("DOUBLE_DOOR_SINGLE_SWING"))).toStrictEqual([]);
  });

  it("a door with no hardware set gets no operation finding (nothing to check against)", () => {
    const m = withOp(apply(set, emptyModel("p5-operation-bare"), [level, wall("W-1", 0), door("D-1", "W-1")]), 42);
    expect(rules(m)).toStrictEqual([]);
  });

  it("Pro's witness: an exit door whose operation isn't text says its swing can't be checked", () => {
    const m = withOp(exitDoor({}, { width: 1000 }), 42);
    expect(ofRule(m, "openings.exit_not_checked").map((f) => f.message)).toStrictEqual(["D-1: exit door not checked; operation \"42\" isn't text, so its swing can't be checked."]);
  });
});

describe("F6: a door width that doesn't read is said, not passed or printed as nonsense", () => {
  const withWidth = (w: unknown) => editDoor(exitDoor(), "D-1", (d) => (d.width = w));

  it.each([[Infinity], [Number.NaN], ["1000"], [-5], [0], [null], [undefined]])("width %p", (w) => {
    const m = withWidth(w);
    expect(rules(m)).toStrictEqual(["openings.exit_not_checked"]);
    expect(ofRule(m, "openings.exit_not_checked")[0]?.message).toMatch(/^D-1: exit door not checked; its width .* isn't a length above 0\.$/);
  });

  it("a readable width still checks", () => {
    expect(rules(withWidth(800))).toStrictEqual(["openings.exit_clear_width"]);
    expect(rules(withWidth(1000))).toStrictEqual([]);
  });
});
