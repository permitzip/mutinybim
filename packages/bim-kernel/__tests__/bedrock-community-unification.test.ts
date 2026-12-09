/** @jest-environment node */
import { asElementId, builtinFormTemplate, formScheduleSupport, nextStoryLevel, type Level } from "../src";
import { referenceBuilding } from "./fixtures/electrical-building";

const lvl = (id: string, name: string, elevationMm: number, buildingStory?: boolean): Level => ({
  id: asElementId(id),
  kind: "level",
  name,
  elevationMm,
  ...(buildingStory !== undefined ? { buildingStory } : {}),
  version: 0,
  authoredRev: {},
});

describe("nextStoryLevel shared kernel primitive", () => {
  it("skips non-story mezzanine/ceiling datums and picks the lowest building story above", () => {
    const levels = [
      lvl("L1", "Level 1", 0),
      lvl("CLG1", "Ceiling 1", 2700, false),
      lvl("MEZ", "Mezzanine", 1800, false),
      lvl("L2", "Level 2", 3600),
      lvl("L3", "Level 3", 7200),
    ];
    expect(nextStoryLevel(levels, 0)?.id).toBe("L2");
    expect(nextStoryLevel(levels, 0, 500)?.id).toBe("L2");
  });

  it("falls back to the lowest non-story level above when no building story exists higher", () => {
    const levels = [
      lvl("L1", "Level 1", 0),
      lvl("ROOF", "Roof", 4200, false),
      lvl("PARAPET", "Parapet", 5000, false),
    ];
    expect(nextStoryLevel(levels, 0)?.id).toBe("ROOF");
    expect(nextStoryLevel(levels, 5000)).toBeNull();
  });
});

describe("formScheduleSupport.boundElementLabel trade-neutral resolution", () => {
  it("resolves live bound element name for any element-bound form schedule and tracks renames", () => {
    const b = referenceBuilding();
    const def = { kind: "custom_equipment", elementId: "l1", template: builtinFormTemplate("panel"), rules: "nec-2023" };
    expect(formScheduleSupport.boundElementLabel(b.head, def)).toBe("L1");
    b.ok({ type: "set_parameters", id: "l1", scope: "instance", values: { panel_name: "AHU-1-LIVE" } });
    expect(formScheduleSupport.boundElementLabel(b.head, def)).toBe("AHU-1-LIVE");
    expect(formScheduleSupport.boundElementLabel(b.head, { kind: "feeder", template: builtinFormTemplate("feeder") })).toBeNull();
  });
});
