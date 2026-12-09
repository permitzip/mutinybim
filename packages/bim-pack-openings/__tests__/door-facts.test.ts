/** @jest-environment node */
import { withPackSet } from "@permitzip/bim-pack";
import type { BimElement, ModelState } from "@permitzip/bim-kernel";
import { clip, doorHanding, doorOf, doorOperation, HARDWARE_SET_KEY, readHanding, resolveSet } from "../src";
import { apply, door, emptyModel, level, openingsSet, saveSet, wall, withElement } from "./helpers/model";

const set = openingsSet();
const base = apply(set, emptyModel("openings-door-facts"), [
  level,
  wall("W-1", 0),
  wall("W-2", 1),
  door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" }),
  door("D-2", "W-2", { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING" }, 1800),
  saveSet("HW-1"),
]);

function withValue(model: ModelState, id: string, key: string, v: unknown): { model: ModelState; el: BimElement } {
  const d = model.elements[id] as BimElement & { values?: Record<string, unknown> };
  const values = { ...(d.values ?? {}) };
  if (v === undefined) delete values[key];
  else values[key] = v;
  const el = { ...d, values } as BimElement;
  return { model: withElement(model, el), el };
}

const setOf = (v: unknown) => {
  const { model, el } = withValue(base, "D-1", HARDWARE_SET_KEY, v);
  return withPackSet(set, () => resolveSet(model.elements, el));
};

describe("doorOf", () => {
  it("is the door for a door opening and null for anything else", () => {
    expect(doorOf(base.elements["D-1"]!)?.id).toBe("D-1");
    expect(doorOf(base.elements["W-1"]!)).toBeNull();
  });
});

describe("resolveSet", () => {
  it("unset when absent or blank", () => {
    expect(setOf(undefined)).toEqual({ s: "unset" });
    expect(setOf("   ")).toEqual({ s: "unset" });
  });
  it("not_text for a non-string", () => expect(setOf(7)).toEqual({ s: "not_text", raw: "7" }));
  it("dangling when no record has that id", () => expect(setOf("HW-404")).toEqual({ s: "dangling", id: "HW-404" }));
  it("ok with the parsed entry for the exact id", () => {
    const r = setOf("HW-1");
    expect(r.s).toBe("ok");
    if (r.s === "ok") expect(r.entry.closingDevice).toBe("closer");
  });
  it("batch 10: another letter case is spelled differently from the saved id, not ok", () => {
    expect(setOf("hw-1")).toEqual({ s: "spelled", raw: "hw-1", savedAs: "HW-1" });
  });
  it("unreadable when the stored record no longer parses", () => {
    const rec = base.elements["etype:openings_hw:HW-1"] as BimElement & { entry: Record<string, unknown> };
    const broken = withElement(base, { ...rec, entry: { ...rec.entry, closingDevice: "telepathy" } } as BimElement);
    const { model, el } = withValue(broken, "D-1", HARDWARE_SET_KEY, "HW-1");
    expect(withPackSet(set, () => resolveSet(model.elements, el))).toEqual({ s: "unreadable", id: "HW-1" });
  });
  it("reads the instance only, never a type value", () => {
    const m = apply(set, base, [{ type: "create_element_type", typeId: "DT-1", name: "Door type (test)", forKinds: ["opening"], values: { [HARDWARE_SET_KEY]: "HW-1" } }]);
    const d = m.elements["D-1"] as BimElement;
    const el = { ...d, typeId: "DT-1" } as BimElement;
    const mm = withElement(m, el);
    expect(withPackSet(set, () => resolveSet(mm.elements, el))).toEqual({ s: "unset" });
  });
});

describe("doorOperation", () => {
  const opOf = (v: unknown) => {
    const { model, el } = withValue(base, "D-1", "architecture.door_operation", v);
    return withPackSet(set, () => doorOperation(model.elements, el));
  };
  it("single swings are single", () => expect(opOf("SINGLE_SWING_LEFT")).toEqual({ op: "SINGLE_SWING_LEFT", leaves: "single" }));
  it("double-acting single leaves are single", () => expect(opOf("DOUBLE_SWING_LEFT")).toEqual({ op: "DOUBLE_SWING_LEFT", leaves: "single" }));
  // Review fix: every IFC DOUBLE_DOOR_* operation, including the three Architecture's choice list leaves out.
  it.each([
    "DOUBLE_DOOR_SINGLE_SWING",
    "DOUBLE_DOOR_DOUBLE_SWING",
    "DOUBLE_DOOR_SLIDING",
    "DOUBLE_DOOR_FOLDING",
    "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_LEFT",
    "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_RIGHT",
    "DOUBLE_DOOR_LIFTING_VERTICAL",
  ])("%s is a pair", (op) => expect(opOf(op).leaves).toBe("pair"));
  it.each(["REVOLVING", "ROLLINGUP", "USERDEFINED", "NOTDEFINED", "TRAPDOOR"])("%s isn't checked", (op) => expect(opOf(op).leaves).toBe("not_checked"));
  it("no operation is a single leaf", () => {
    expect(opOf(undefined)).toEqual({ op: null, leaves: "single" });
    expect(opOf("  ")).toEqual({ op: null, leaves: "single" });
  });
  it("normalises letter case and spaces", () => expect(opOf(" double_door_single_swing ")).toEqual({ op: "DOUBLE_DOOR_SINGLE_SWING", leaves: "pair" }));
});

describe("readHanding (review fix)", () => {
  it("tells a reader that throws apart from a door with no handing", () => {
    const m = apply(set, emptyModel("openings-handing-states"), [level, wall("W-1", 0), door("D-1", "W-1")]);
    const d = m.elements["D-1"]!;
    expect(readHanding(m.elements, d, () => {
      throw new Error("provider failed");
    })).toEqual({ s: "error" });
    expect(readHanding(m.elements, d, () => "")).toEqual({ s: "none" });
    expect(readHanding(m.elements, d, () => " lh ")).toEqual({ s: "ok", handing: "LH" });
  });
});

describe("doorHanding", () => {
  it("is the resolved handing the schedule shows", () => {
    withPackSet(set, () => expect(doorHanding(base.elements, base.elements["D-1"]!)).toBe("LH"));
  });
  it("a pair door has no single handing or a resolved one, never a throw", () => {
    withPackSet(set, () => expect(() => doorHanding(base.elements, base.elements["D-2"]!)).not.toThrow());
  });
});

describe("clip", () => {
  it("keeps short text and cuts long text to 160 characters", () => {
    expect(clip("short")).toBe("short");
    const long = "x".repeat(200);
    expect(clip(long)).toHaveLength(160);
    expect(clip(long).endsWith("…")).toBe(true);
  });
});
