/** @jest-environment node */
// OP-6: the electrified-lock fields on a hardware set. Made-up sets only; no device is named.
import { withPackSet } from "@permitzip/bim-pack";
import { catalogEntryOf, evaluateFormSchedule, type FormScheduleDefinition } from "@permitzip/bim-kernel";
import { EGRESS_SIDES, ELECTRIFIED_LOCKS, HARDWARE_SET_FORM, HARDWARE_SET_SCHEMA } from "../src";
import { apply, emptyModel, level, openingsSet, refusal, saveSet } from "./helpers/model";

const set = openingsSet();
const base = apply(set, emptyModel("openings-electrified-lock"), [level]);
const stored = (m: ReturnType<typeof apply>, id: string) => withPackSet(set, () => catalogEntryOf(m.elements, "openings.hardware_set", id));

describe("electrified-lock fields on a hardware set", () => {
  it("offer a flag and fail state in one field, and what the lock does on the egress side", () => {
    expect(ELECTRIFIED_LOCKS).toEqual(["none", "fail_safe", "fail_secure"]);
    expect(EGRESS_SIDES).toEqual(["free", "held_when_locked"]);
  });

  it("a set saved without them still reads, as not electrified", () => {
    expect(HARDWARE_SET_SCHEMA.safeParse(saveSet("HW-1").entry).success).toBe(true);
    const e = stored(apply(set, base, [saveSet("HW-1")]), "HW-1");
    expect(e?.electrifiedLock).toBeUndefined();
    expect(e?.egressSide).toBeUndefined();
  });

  it.each([
    ["fail_safe", "free"],
    ["fail_safe", "held_when_locked"],
    ["fail_secure", "free"],
    ["fail_secure", "held_when_locked"],
  ])("saves a %s lock whose egress side is %s", (lock, side) => {
    const e = stored(apply(set, base, [saveSet("HW-1", { electrifiedLock: lock, egressSide: side })]), "HW-1");
    expect([e?.electrifiedLock, e?.egressSide]).toEqual([lock, side]);
  });

  it("refuses an electrified lock with no egress side, naming the field", () => {
    expect(refusal(set, base, saveSet("HW-1", { electrifiedLock: "fail_secure" }))).toMatch(/egressSide/);
  });

  it("refuses an egress side with no electrified lock, naming the field", () => {
    expect(refusal(set, base, saveSet("HW-1", { egressSide: "held_when_locked" }))).toMatch(/egressSide/);
    expect(refusal(set, base, saveSet("HW-1", { electrifiedLock: "none", egressSide: "free" }))).toMatch(/egressSide/);
  });

  it("accepts 'none' with no egress side", () => {
    expect(refusal(set, base, saveSet("HW-1", { electrifiedLock: "none" }))).toBeNull();
  });

  it("refuses a choice it doesn't know", () => {
    expect(refusal(set, base, saveSet("HW-1", { electrifiedLock: "sometimes", egressSide: "free" }))).not.toBeNull();
    expect(refusal(set, base, saveSet("HW-1", { electrifiedLock: "fail_safe", egressSide: "sometimes" }))).not.toBeNull();
  });
});

describe("the hardware-set form", () => {
  it("shows both fields after the slice-1 columns, with 'none' for a set saved without them", () => {
    const m = apply(set, base, [saveSet("HW-1"), saveSet("HW-2", { electrifiedLock: "fail_safe", egressSide: "held_when_locked" })]);
    const def: FormScheduleDefinition = { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! };
    const form = withPackSet(set, () => evaluateFormSchedule(m, def));
    expect(form.problem).toBeNull();
    // Batch 7 added the mechanical-lock column after these two.
    expect(form.grid.rows.map((r) => r.slice(-3, -1))).toEqual([
      ["none", ""],
      ["fail_safe", "held_when_locked"],
    ]);
  });
});
