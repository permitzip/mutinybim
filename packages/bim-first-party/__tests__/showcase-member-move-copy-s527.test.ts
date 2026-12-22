/**
 * @jest-environment node
 *
 * Showcase S-527: a bay of two columns, a girder and two anchored footings
 * moved with one `move_elements`, then copied with one `copy_elements`.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof, type Beam, type Component } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { MEMBER_COPY_IDS, MEMBER_MOVE_IDS, MEMBER_MOVE_SHEET } from "../src/seed/showcase-member-move-copy";

const model = createShowcaseDemoModel("showcase-s527");
const get = <T>(id: string) => model.elements[id] as unknown as T;

describe("Showcase S-527: members moved and copied", () => {
  it("keeps the girder's length through the move and the copy, and the footings on their columns", () => {
    const moved = get<Beam>(MEMBER_MOVE_IDS.girder);
    const copy = get<Beam>(MEMBER_COPY_IDS.girder);
    expect(copy.end.x - copy.start.x).toBeCloseTo(moved.end.x - moved.start.x, 6);
    expect(copy.start.y - moved.start.y).toBeCloseTo(24 * 304.8, 6);
    for (const [footingId, columnId] of [[MEMBER_MOVE_IDS.footingWest, MEMBER_MOVE_IDS.west], [MEMBER_COPY_IDS.footingEast, MEMBER_COPY_IDS.east]] as const) {
      const footing = get<Component>(footingId);
      expect(footing.anchor).toEqual({ kind: "element", id: columnId });
      expect(footing.position).toEqual(get<Component>(columnId).position);
    }
  });

  it("prints the plan, the schedule and the note on S-527", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, MEMBER_MOVE_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("MEMBERS MOVED AND COPIED");
    expect(svg).toContain("GIRDERS AFTER MOVE AND COPY");
    for (const mark of ["MM-G1", "MM-G2"]) expect(svg.split(`>${mark}<`).length - 1).toBe(2);
    expect(sheetProof(model, MEMBER_MOVE_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0 });
  });
});
