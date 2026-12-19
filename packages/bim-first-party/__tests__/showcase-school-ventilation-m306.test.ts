/**
 * @jest-environment node
 *
 * M-306: a classroom for ages 5 to 8, an art room and a gym on RTU-S1. Each
 * room's people, outdoor air and exhaust come from its space use (IMC 2021
 * Table 403.3.1.1), and the art room's use limits how much of its air may
 * return to a unit it shares with other rooms.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { evaluateMultiZoneSystemFromModel, renderPressurizationTable, renderVentilationTable } from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed";
import { SCHOOL_VENTILATION as S } from "../src/seed/showcase-school-ventilation";

describe("Showcase M-306 school ventilation by space use", () => {
  const model = createShowcaseDemoModel("showcase-school-ventilation");
  const table = (zoneId: string) => renderVentilationTable(model, { kind: "ventilation", scope: { kind: "zone", zoneId } }).text;

  it("pins each room's use from the library", () => {
    const useOf = (id: string) => {
      const space = model.elements[id];
      return space?.kind === "space" ? space.use?.useId : undefined;
    };
    expect(useOf(S.spaces.classroom)).toBe("classroom_5_8");
    expect(useOf(S.spaces.art)).toBe("art_classroom");
    expect(useOf(S.spaces.gym)).toBe("gym_play_area");
  });

  it("reads people, outdoor air and exhaust from each use", () => {
    expect(table(S.zones.classroom)).toContain("S101 CLASSROOM (AGES 5-8) | Classrooms (ages 5 to 8) | 900 ft² | 23 | Rp 10 | Ra 0.12 | Vbz 338 | Ez 1 | Voz 338 | Exh —");
    expect(table(S.zones.art)).toContain("S102 ART ROOM | Art classrooms | 1,000 ft² | 20 | Rp 10 | Ra 0.18 | Vbz 380 | Ez 1 | Voz 380 | Exh 700");
    expect(table(S.zones.gym)).toContain("S103 GYM | Gym, stadium and arena play areas | 5,000 ft² | 35 | Rp 20 | Ra 0.18 | Vbz 1,600 | Ez 1 | Voz 1,600 | Exh —");
  });

  it("shows the art room's required exhaust against the fan drawn in it", () => {
    const text = renderPressurizationTable(model, { kind: "pressurization", scope: { kind: "zone", zoneId: S.zones.art } }).text;
    expect(text).toContain("EF-S1 | Exhaust | School · Art room | −700");
    expect(text).toContain("exhaust required 700 cfm");
  });

  it("warns that too much of the art room's air can return to the shared unit", () => {
    const system = evaluateMultiZoneSystemFromModel(model.elements, S.unitId as Parameters<typeof evaluateMultiZoneSystemFromModel>[1], { standard: "imc" });
    expect(system.unitComparison).toBe("meets");
    expect(system.recirculation).toMatchObject({ status: "over", groups: [{ maxSupplyFraction: 0.1, spaceIds: [S.spaces.art], suppliedCfm: 1500, exhaustCfm: 700, returnedCfm: 800, within: false }] });
    const warnings = system.issues.filter((i) => i.severity === "warning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain("up to 10.8% of its supply air can be air recirculated from S102 ART ROOM; the limit is 10%");
    expect(warnings[0]?.cite?.map((c) => c.clause)).toEqual(["Table 403.3.1.1 note g; 403.2.1 item 4"]);
  });

  it("prints the tables and the check on the sheet, inside the border", () => {
    // Text notes print with non-breaking spaces.
    const svg = sceneToSvg(buildSheetSceneFor(model, S.sheetId, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    for (const text of ["M-306", "Classrooms (ages 5 to 8)", "Art classrooms", "Gym, stadium and arena play areas", "EF-S1"]) expect(svg).toContain(text);
    expect(svg).toContain("RECIRCULATION FROM THE ART ROOM, AS SEEDED");
    const { counts } = sheetProof(model, S.sheetId, { projectName: "Showcase" });
    expect(counts.viewport_overhang).toBe(0);
    expect(counts.title_block_overflow).toBe(0);
    expect(counts.collision).toBe(0);
  });

  it("keeps the study off the building's own plans", () => {
    const group = model.elements["group-m306-school-ventilation"];
    expect(group).toMatchObject({ entry: { type: "group", defaultVisibility: "hide" } });
    for (const id of [...Object.values(S.spaces), S.unitId, S.fanId]) expect(model.elements[id]).toMatchObject({ groupId: "group-m306-school-ventilation" });
  });
});
