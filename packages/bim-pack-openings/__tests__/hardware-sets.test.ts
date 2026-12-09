/** @jest-environment node */
import { packFieldRegistry, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { catalogEntryOf, catalogRecords, evaluateFormSchedule, formTemplateSchema, type BimElement, type FormScheduleDefinition } from "@permitzip/bim-kernel";
import { buildRowSet, openSchedule, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { scheduleTemplateItemSchema } from "@permitzip/bim-library";
import { DOOR_SCHEDULE, HARDWARE_SET_FORM, HARDWARE_SET_KEY, HARDWARE_SET_SCHEMA, OPENINGS_PARAMETER_SET } from "../src";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const base = apply(set, emptyModel("openings-hardware-sets"), [
  level,
  wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
  door("D-1", "W-1", { "arch.fire_rating": "45 min", "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" }),
  saveSet("HW-1", { name: "Closer and latch" }),
  setValues(["D-1"], { [HARDWARE_SET_KEY]: "HW-1" }),
]);

describe("hardware-set records", () => {
  it("saves a record keyed by its id and lists it", () => {
    withPackSet(set, () => {
      const entry = catalogEntryOf(base.elements, "openings.hardware_set", "HW-1");
      expect(entry?.name).toBe("Closer and latch");
      expect(catalogRecords(base, "openings.hardware_set").map((r) => r.id)).toEqual(["etype:openings_hw:HW-1"]);
    });
  });

  it("refuses an entry with an unknown field or an unknown choice", () => {
    expect(HARDWARE_SET_SCHEMA.safeParse({ ...saveSet("HW-2").entry as object, extra: 1 }).success).toBe(false);
    expect(refusal(set, base, saveSet("HW-2", { closingDevice: "magic" }))).not.toBeNull();
  });

  it("refuses to delete a set a door still names", () => {
    const msg = refusal(set, base, { type: "delete_catalog_entry", entryType: "openings.hardware_set", name: "HW-1" });
    expect(msg).toMatch(/used by/);
    expect(msg).toMatch(/D-1/);
  });

  it("renaming a set follows onto the doors that name it", () => {
    const renamed = apply(set, base, [saveSet("HW-9", { name: "Closer and latch" }, "HW-1")]);
    expect((renamed.elements["D-1"] as { values?: Record<string, unknown> }).values?.[HARDWARE_SET_KEY]).toBe("HW-9");
    withPackSet(set, () => expect(catalogEntryOf(renamed.elements, "openings.hardware_set", "HW-1")).toBeNull());
  });

  it("deletes a set once no door names it", () => {
    const cleared = apply(set, base, [setValues(["D-1"], { [HARDWARE_SET_KEY]: null }), { type: "delete_catalog_entry", entryType: "openings.hardware_set", name: "HW-1" }]);
    withPackSet(set, () => expect(catalogRecords(cleared, "openings.hardware_set")).toEqual([]));
  });
});

describe("the door field", () => {
  it("registers Hardware set (Openings) on arch.door as text", () => {
    expect(OPENINGS_PARAMETER_SET.parameters.map((p) => p.key)).toEqual([HARDWARE_SET_KEY]);
    const f = withPackSet(set, () => packFieldRegistry(set).field("arch.door", HARDWARE_SET_KEY));
    expect(f?.label).toBe("Hardware set (Openings)");
    expect(f?.valueType).toBe("text");
  });
});

describe("door hardware schedule", () => {
  const def = DOOR_SCHEDULE.item.definition;
  const ctx = () => ({ viewId: "t", revision: base.revision, registry: packFieldRegistry(set) });

  it("is a valid library schedule template", () => {
    expect(() => scheduleTemplateItemSchema.parse(DOOR_SCHEDULE.item)).not.toThrow();
    expect(withPackSet(set, () => validateScheduleDefinition(base, def, ctx()))).toEqual([]);
  });

  it("lists the door with its mark, rating, handing and hardware set", () => {
    const rows = withPackSet(set, () => buildRowSet(base, def, ctx()));
    const i = rows.elementIds.indexOf("D-1");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(rows.values.get("mark")?.values[i]).toBe("D-1");
    // The Architecture rating field words the rating ("45 min" prints as "45-minute").
    expect(rows.values.get("fire_rating")?.values[i]).toBe("45-minute");
    expect(rows.values.get("handing")?.values[i]).toBe("LH");
    expect(rows.values.get(HARDWARE_SET_KEY)?.values[i]).toBe("HW-1");
  });

  // Control for the review's schedule-edit finding: opened with the add-on's fields (as the model server opens it),
  // the hardware-set cell plans a real edit, and saving it clears the missing-set warning. The editor's planner
  // opening over the built-in registry is the host gap (review-door-schedules.test.ts).
  it("plans and saves a hardware-set cell edit when opened with the add-on's fields", () => {
    const unset = apply(set, base, [setValues(["D-1"], { [HARDWARE_SET_KEY]: null })]);
    expect(runPackLint(unset, set).map((f) => f.rule)).toContain("openings.hardware_set_missing");
    const session = withPackSet(set, () => openSchedule(unset, def, { viewId: "t", revision: unset.revision, registry: packFieldRegistry(set) }));
    const rows = session.rows();
    const i = rows.elementIds.indexOf("D-1");
    expect(rows.columns.find((c) => c.id === HARDWARE_SET_KEY)?.writer).toEqual({ scope: "instance" });
    const plan = withPackSet(set, () => session.planEdit({ rowKey: rows.rowKeys[i]!, columnId: HARDWARE_SET_KEY, value: "HW-1" }));
    if (!plan.ok) throw new Error(plan.reason);
    const saved = apply(set, unset, plan.commands);
    expect(runPackLint(saved, set).map((f) => f.rule)).not.toContain("openings.hardware_set_missing");
  });
});

describe("hardware set form schedule", () => {
  it("has a template the kernel's form template schema accepts", () => {
    expect(() => formTemplateSchema.parse(HARDWARE_SET_FORM.template)).not.toThrow();
  });

  it("lists every saved set by name", () => {
    const model = apply(set, base, [saveSet("HW-0", { name: "Pair coordinator", pairHardware: "coordinator" })]);
    const def: FormScheduleDefinition = { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! };
    const form = withPackSet(set, () => evaluateFormSchedule(model, def));
    expect(form.problem).toBeNull();
    expect(form.grid.rowIds).toEqual([["etype:openings_hw:HW-0"], ["etype:openings_hw:HW-1"]]);
    expect(form.grid.rows[0]).toContain("coordinator");
  });

  it("prints a stored field that isn't text as unreadable, not as a blank cell (review fix)", () => {
    const stored = Object.values(base.elements).find((el) => el.kind === "service_catalog" && el.entry.type === "openings.hardware_set");
    if (stored?.kind !== "service_catalog") throw new Error("no stored set");
    const bad = withElement(base, { ...stored, entry: { ...stored.entry, closingDevice: 3 } } as BimElement);
    const def: FormScheduleDefinition = { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! };
    const form = withPackSet(set, () => evaluateFormSchedule(bad, def));
    expect(form.grid.rows[0]).toContain("unreadable (3)");
  });
});
