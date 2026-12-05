/** @jest-environment node */
// Batch 17: tests that kill the hardware-family mutants that survived the mutation sweep (VERIFICATION.md, Batch 17).
// Made-up walls, doors and windows only.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { doorOf, doorOperation, OPERATION_KEY } from "../src";
import { saveExitTable } from "./fixtures/exit-table";
import { saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();

/** A window in a rated wall, beside a door that every family of rules has something to say about. */
function windowBesideDoor(): ModelState {
  return apply(set, emptyModel("b17-window"), [
    level,
    saveTable(),
    saveExitTable(),
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    { type: "create_hosted", elementId: "WIN-1", kind: "opening", openingType: "window", mark: "WIN-1", hostId: "W-1", s: 600, side: 1, size: { widthMm: 900, heightMm: 1200 }, values: {} },
    door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.occupant_load": 60, "openings.egress_door": true }, 800),
    saveSet("HW-1", { closingDevice: "none", electrifiedLock: "fail_secure", egressSide: "held_when_locked" }),
    setValues(["D-1"], { "openings.hardware_set": "HW-1", "openings.door_type": "DT-NOT-IN-LIBRARY" }),
  ]);
}

describe("a window is not a door", () => {
  // Every rule runs on every opening; a window must leave each one at its first line. The door beside it shows the
  // rules did run (a sweep mutant that dropped a door guard crashed here, or reported the window as a door).
  it("no openings rule reports the window, and the door beside it is still checked", () => {
    const found = runPackLint(windowBesideDoor(), set).filter((f) => f.rule.startsWith("openings."));
    expect(found.filter((f) => f.elementIds.includes("WIN-1"))).toEqual([]);
    expect(found.filter((f) => f.elementIds.includes("D-1")).length).toBeGreaterThan(0);
  });

  it("doorOf reads a door and refuses a window", () => {
    const m = windowBesideDoor();
    expect(doorOf(m.elements["D-1"]!)?.id).toBe("D-1");
    expect(doorOf(m.elements["WIN-1"]!)).toBeNull();
    expect(doorOf(m.elements["W-1"]!)).toBeNull();
  });
});

describe("doorOperation on a stored value that isn't text", () => {
  const withOp = (v: unknown) => {
    const m = apply(set, emptyModel("b17-op"), [level, wall("W-1", 0), door("D-1", "W-1")]);
    const d = m.elements["D-1"] as BimElement & { values?: Record<string, unknown> };
    const el = { ...d, values: { ...(d.values ?? {}), [OPERATION_KEY]: v } } as BimElement;
    return withPackSet(set, () => doorOperation(withElement(m, el).elements, el));
  };

  it("an object is quoted as JSON, so the reader sees what was stored", () => {
    expect(withOp({ leaves: 2 })).toEqual({ op: null, leaves: "unreadable", raw: '{"leaves":2}' });
  });

  it("a number is quoted as written", () => {
    expect(withOp(7)).toEqual({ op: null, leaves: "unreadable", raw: "7" });
  });
});
