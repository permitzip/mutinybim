// SPDX-License-Identifier: Apache-2.0
/**
 * School rooms by space use: a classroom for ages 5 to 8, an art room and a
 * gym on one rooftop unit. On the Showcase these are the rooms of sheet M-306;
 * on any other model the script draws the same three rooms first.
 *
 * A room's use sets its people, outdoor air and exhaust, each with the clause
 * it comes from. The art room's use also requires exhaust and limits how much
 * of its air may come back in a supply airstream shared with other rooms. As
 * drawn, fan EF-S1 draws only the required 700 cfm and the unit is over that
 * limit; raising the fan brings it within. To put a use on a room of your own:
 * `building.editSpace(ctx, spaceId, { use: "art_classroom" })`.
 */
import { building, defineScript, mechanical, parts, units } from "@permitzip/bim-script";

const UNIT = "m306-rtu-s1";
const FAN = "m306-ef-s1";
const ART_ZONE = "zone-m306-art";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "space", "zone"], calc: ["mech.ventilation_multi_zone", "mech.pressurization"] },
  notes: { publicNote: "Raised the art room exhaust fan so less of the room's air can return to the unit it shares with other rooms." },
  parameters: {
    exhaust_cfm: { type: "number", label: "Art room fan exhaust, cfm (700 is the code minimum here; try 900)", default: 900 },
  },
  run(ctx, { exhaust_cfm }) {
    const education = building.spaceUses(ctx).filter((u) => u.category === "Education");
    ctx.report(
      "Education space uses",
      education.map((u) => ({
        id: u.id,
        name: u.name,
        peoplePer1000Ft2: u.occupantsPer1000Ft2 ?? null,
        outdoorAirCfmPerPerson: u.outdoorAirCfmPerPerson ?? null,
        outdoorAirCfmPerFt2: u.outdoorAirCfmPerFt2 ?? null,
        exhaustCfmPerFt2: u.exhaustCfmPerFt2 ?? null,
        recirculationLimit: u.recirculation?.maxSupplyFraction ?? null,
        cite: u.ventilationCite ?? null,
      })),
    );

    // Off the Showcase: the same three rooms, their zones, the unit and the fan.
    if (!ctx.model.find(UNIT)) {
      const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
      const room = (number: string, name: string, use: string, x: number, w: number, d: number) =>
        building.space(ctx, { level, number, name, use, outline: [{ x: units.ft(x), y: units.ft(0) }, { x: units.ft(x + w), y: units.ft(0) }, { x: units.ft(x + w), y: units.ft(d) }, { x: units.ft(x), y: units.ft(d) }] });
      const classroom = room("S101", "CLASSROOM (AGES 5-8)", "classroom_5_8", 0, 30, 30);
      const art = room("S102", "ART ROOM", "art_classroom", 40, 40, 25);
      const gym = room("S103", "GYM", "gym_play_area", 90, 100, 50);
      const box = (name: string, size: number, airflows: readonly string[]) => {
        const part = parts.part("School ventilation", { type: name, category: "generic" });
        part.box({ length: units.mm(size), width: units.mm(size), height: units.mm(size / 2) });
        for (const key of airflows) part.instanceParam(key, { kind: "number", label: key.replace("_cfm", " airflow"), unit: "cfm", min: 0 });
        return part.build();
      };
      ctx.edit({ type: "place_part", partId: UNIT, typeId: "example.school-unit", partType: box("Rooftop unit", 2000, ["supply_cfm", "outdoor_cfm"]), levelId: level, position: { x: -3600, y: 4500 }, mark: "RTU-S1", values: { supply_cfm: 7400, outdoor_cfm: 3000 } });
      ctx.edit({ type: "place_part", partId: FAN, typeId: "example.school-fan", partType: box("Exhaust fan", 600, ["exhaust_cfm"]), levelId: level, position: { x: 18300, y: 3600 }, mark: "EF-S1", values: { exhaust_cfm: 700 } });
      const zone = (zoneId: string, name: string, spaceId: string, supply_cfm: number) => {
        ctx.edit({ type: "create_zone", zoneId, name, purpose: "ventilation", spaceIds: [spaceId], servedBy: UNIT });
        ctx.edit({ type: "set_element_values", elementIds: [zoneId], values: { supply_cfm } });
      };
      zone("zone-m306-classroom", "School · Classroom", classroom, 900);
      zone(ART_ZONE, "School · Art room", art, 1500);
      zone("zone-m306-gym", "School · Gym", gym, 5000);
    }

    const check = (label: string) => {
      const system = mechanical.ventilationMultiZone(ctx, { unitId: UNIT, standard: "imc" });
      ctx.report(label, {
        status: system.recirculation?.status ?? null,
        groups: system.recirculation?.groups ?? [],
        warnings: system.issues.filter((i) => i.severity === "warning").map((i) => i.message),
      });
    };
    check("Recirculation as drawn");
    ctx.edit({ type: "set_parameters", id: FAN, scope: "instance", values: { exhaust_cfm } });
    check("Recirculation with the fan raised");

    const balance = mechanical.airBalance(ctx, { scope: "zone", zoneId: ART_ZONE });
    ctx.report("Art room air balance", { zones: balance.zones, issues: balance.issues });
  },
});
