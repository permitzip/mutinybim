import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import { openingKeepOutZones } from "../src";
import { PackSet, withPackSet } from "../src/packs";
import { element, twoLevels } from "./a13a-fixtures";

const ZONES = {
  "opening.keep_out.headroom_mm": 600,
  "opening.keep_out.backroom_mm": 2500,
  "opening.keep_out.sideroom_left_mm": 300,
  "opening.keep_out.sideroom_right_mm": 450,
  "opening.keep_out.operator_service_mm": 700,
  "opening.keep_out.operator_side": "right",
};

describe("opening keep-out zones", () => {
  it("resolves typed door zones from command-created geometry and preserves the host side", () => {
    withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => {
      const m = twoLevels("opening-zones");
      m.ok({ type: "create_element_type", typeId: "sectional", name: "Sectional", classId: "ohdoor.sectional", forKinds: ["opening"], values: ZONES });
      m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L2", size: { thicknessMm: 200, heightMm: 4000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } } });
      m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "O-1", hostId: "wall", s: 2500, side: -1, typeId: "sectional", size: { widthMm: 3000, heightMm: 2400 } });
      m.ok({ type: "set_element_class", elementIds: ["door"], classId: "ohdoor.sectional" });
      const door = element(m.head, "door");
      if (door.kind !== "opening") throw new Error("expected a hosted opening");

      const zones = openingKeepOutZones(m.head, door);
      expect(door.values?.["host.side"]).toBe(-1);
      expect(zones.map((z) => z.id)).toEqual(["headroom", "backroom", "sideroom-left", "sideroom-right", "operator-service"]);
      expect(zones[0]).toMatchObject({ bottomMm: 6400, topMm: 7000 });
      expect(zones[0]?.corners[0]?.y).toBeCloseTo(-100, 5);
      expect(zones[0]?.corners[2]?.y).toBeCloseTo(-2600, 5);
      expect(zones[1]).toMatchObject({ bottomMm: 4000, topMm: 6400 });
      expect(zones[4]?.corners.map((p) => p.x)).toEqual([4000, 4700, 4700, 4000]);
      m.ok({ type: "create_hosted", elementId: "swing", kind: "opening", openingType: "door", mark: "D-1", hostId: "wall", s: 500, side: 1, size: { widthMm: 900, heightMm: 2100 } });
      const swing = element(m.head, "swing");
      if (swing.kind !== "opening") throw new Error("expected a hosted opening");
      expect(openingKeepOutZones(m.head, swing)).toEqual([]);
    });
  });

  it("keeps valid zones when one type dimension is missing or invalid", () => {
    withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => {
      const m = twoLevels("partial-opening-zones");
      m.ok({ type: "create_element_type", typeId: "partial", name: "Partial", classId: "ohdoor.sectional", forKinds: ["opening"], values: {
        ...ZONES,
        "opening.keep_out.headroom_mm": 0,
      } });
      m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L2", size: { thicknessMm: 200, heightMm: 4000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } } });
      m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "O-1", hostId: "wall", s: 2500, side: 1, typeId: "partial", size: { widthMm: 3000, heightMm: 2400 } });
      m.ok({ type: "set_element_class", elementIds: ["door"], classId: "ohdoor.sectional" });
      const door = element(m.head, "door");
      if (door.kind !== "opening") throw new Error("expected a hosted opening");
      expect(openingKeepOutZones(m.head, door).map((zone) => zone.id)).toEqual(["backroom", "sideroom-left", "sideroom-right", "operator-service"]);
    });
  });
});
