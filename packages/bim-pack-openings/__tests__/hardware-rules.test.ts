/** @jest-environment node */
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { RULE_IDS } from "../src";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall, withElement, type SetFields } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;
const HW = new Set<string>([R.hardwareSetMissing, R.handingMismatch, R.pairHardwareMissing, R.pairHardwareOnSingle]);

function oneDoor(doorValues: Record<string, unknown>, fields: SetFields | null, opts: { assign?: unknown; widthMm?: number } = {}): ModelState {
  const raws: unknown[] = [level, wall("W-1", 0), door("D-1", "W-1", doorValues, opts.widthMm ?? 900)];
  if (fields !== null) raws.push(saveSet("HW-1", fields));
  if (opts.assign !== undefined) raws.push(setValues(["D-1"], { "openings.hardware_set": opts.assign }));
  return apply(set, emptyModel("openings-hardware-rules"), raws);
}

const hw = (m: ModelState) => runPackLint(m, set).filter((f) => HW.has(f.rule));
const LH = { "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" };

describe("hardware_set_missing", () => {
  it("is not available until the model has a hardware set, so switching the add-on on floods nothing", () => {
    const m = apply(set, emptyModel("openings-hw-none"), [level, wall("W-1", 0), door("D-1", "W-1", LH)]);
    expect(hw(m)).toEqual([]);
    const engine = new LintEngine();
    const av = withPackSet(set, () => {
      engine.build(m);
      return engine.availability(DEFAULT_LINT_CONFIG).find((a) => a.rule === R.hardwareSetMissing);
    });
    expect(av).toMatchObject({ available: false, reason: "No hardware sets in this model yet" });
  });

  it("a door with no set warns once other sets exist", () => {
    const out = hw(oneDoor(LH, {}));
    expect(out.map((f) => [f.rule, f.severity, f.message])).toEqual([[R.hardwareSetMissing, "warning", "D-1: no hardware set assigned (Hardware set (Openings))."]]);
  });

  it("a set id nothing is saved under", () => {
    expect(hw(oneDoor(LH, {}, { assign: "HW-404" })).map((f) => f.message)).toEqual(['D-1: hardware set "HW-404" isn\'t saved in this model.']);
  });

  it("an id with spaces at its ends matches no set as written, as the door schedule shows it (review fix)", () => {
    const f = hw(oneDoor(LH, {}, { assign: "  HW-1  " }));
    expect(f.map((x) => [x.rule, x.message])).toEqual([[R.hardwareSetMissing, 'D-1: hardware set "  HW-1  " has spaces at its ends, so it matches no saved set as written.']]);
  });

  it("a value that isn't text", () => {
    const m = oneDoor(LH, {});
    const d = m.elements["D-1"] as BimElement & { values?: Record<string, unknown> };
    const odd = withElement(m, { ...d, values: { ...(d.values ?? {}), "openings.hardware_set": 12 } } as BimElement);
    expect(hw(odd).map((f) => f.message)).toEqual(["D-1: hardware set value 12 isn't text; enter a hardware set id."]);
  });

  it("a stored set the add-on can't read", () => {
    const m = oneDoor(LH, {}, { assign: "HW-1" });
    const rec = m.elements["etype:openings_hw:HW-1"] as BimElement & { entry: Record<string, unknown> };
    const broken = withElement(m, { ...rec, entry: { ...rec.entry, latching: "string" } } as BimElement);
    expect(hw(broken).map((f) => f.message)).toEqual(['D-1: hardware set "HW-1" has fields this add-on can\'t read; save it again.']);
  });

  it("a door with a good set is quiet", () => {
    expect(hw(oneDoor(LH, {}, { assign: "HW-1" }))).toEqual([]);
  });
});

describe("hardware_handing_mismatch", () => {
  it("non-handed sets fit any door", () => {
    expect(hw(oneDoor({ ...LH, "architecture.door_handing": "RH" }, { handed: "non_handed" }, { assign: "HW-1" }))).toEqual([]);
  });

  it("a matching handed set is quiet", () => {
    expect(hw(oneDoor(LH, { handed: "LH" }, { assign: "HW-1" }))).toEqual([]);
  });

  it("an opposite hand warns", () => {
    const out = hw(oneDoor(LH, { handed: "RH" }, { assign: "HW-1" }));
    expect(out.map((f) => [f.rule, f.severity, f.message])).toEqual([[R.handingMismatch, "warning", "D-1: handing LH doesn't match hardware set HW-1 (RH)."]]);
  });

  it("a reverse bevel says so", () => {
    expect(hw(oneDoor({ ...LH, "architecture.door_handing": "LHR" }, { handed: "LH" }, { assign: "HW-1" })).map((f) => f.message)).toEqual(["D-1: handing LHR is the reverse bevel of hardware set HW-1 (LH)."]);
  });

  it("the resolved handing counts: a left swing on the far side is LHR", () => {
    const m = apply(set, emptyModel("openings-hw-side"), [level, wall("W-1", 0), { ...door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT" }), side: -1 }, saveSet("HW-1", { handed: "LHR" }), setValues(["D-1"], { "openings.hardware_set": "HW-1" })]);
    expect(hw(m)).toEqual([]);
  });

  it("a door with no handing and a handed set", () => {
    expect(hw(oneDoor({ "architecture.door_operation": "SLIDING_TO_LEFT" }, { handed: "RH" }, { assign: "HW-1" })).map((f) => f.message)).toEqual(["D-1: no handing on the door; hardware set HW-1 is RH."]);
  });
});

// Batch 14: hardware_operation_mismatch is two rules, one claim each (Dot's batch 13 check, F1).
describe("pair_hardware_missing and pair_hardware_on_single_leaf", () => {
  it("a pair without pair hardware warns", () => {
    const out = hw(oneDoor({ "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING" }, {}, { assign: "HW-1", widthMm: 1800 }));
    expect(out.map((f) => [f.rule, f.severity, f.message])).toEqual([[R.pairHardwareMissing, "warning", "D-1: no pair hardware (hardware set HW-1) on a pair door (DOUBLE_DOOR_SINGLE_SWING)."]]);
  });

  it("a pair with pair hardware is quiet", () => {
    expect(hw(oneDoor({ "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING" }, { pairHardware: "coordinator" }, { assign: "HW-1", widthMm: 1800 }))).toEqual([]);
  });

  it("a single leaf with pair hardware warns", () => {
    expect(hw(oneDoor(LH, { pairHardware: "flush_bolts" }, { assign: "HW-1" })).map((f) => [f.rule, f.message])).toEqual([[R.pairHardwareOnSingle, "D-1: pair hardware flush_bolts (hardware set HW-1) on a single-leaf door (SINGLE_SWING_LEFT)."]]);
  });

  it("a door with no operation is a single leaf", () => {
    expect(hw(oneDoor({}, { pairHardware: "coordinator" }, { assign: "HW-1" })).map((f) => f.message)).toEqual(['D-1: pair hardware coordinator (hardware set HW-1) on a single-leaf door (no operation).']);
  });

  it.each(["REVOLVING", "USERDEFINED"])("%s isn't checked", (op) => {
    expect(hw(oneDoor({ "architecture.door_operation": op }, { pairHardware: "coordinator" }, { assign: "HW-1" }))).toEqual([]);
  });
});
