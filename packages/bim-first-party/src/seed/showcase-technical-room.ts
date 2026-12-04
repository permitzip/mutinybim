// SPDX-License-Identifier: Apache-2.0
import type { Command, TechnicalRoomFitSpec } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({x,y});
export const SHOWCASE_TECHNICAL_ROOM_FIT: TechnicalRoomFitSpec = {
  equipmentId: "rtu-1", drawingBasisIds: ["view-mech-roof"], inletIds: ["return"], clearanceIds: ["service", "headroom"],
  variants: [{name:"Wider installation region",regionId:"region-fit-a"},{name:"Reduced installation region",regionId:"region-fit-b"}],
};

export function showcaseTechnicalRoomPlate(): readonly Command[] {
  return [
    { type: "create_zone", zoneId: "region-fit-a", name: "TF-A Wide RTU service region", purpose: "firm:fit_review_region",
      outline: { levelId: "L2", outline: [pt(12500,2300),pt(17800,2300),pt(17800,7200),pt(12500,7200)] } },
    { type: "create_zone", zoneId: "region-fit-b", name: "TF-B Tight RTU service region", purpose: "firm:fit_review_region",
      outline: { levelId: "L2", outline: [pt(12500,2300),pt(16100,2300),pt(16100,7200),pt(12500,7200)] } },
    { type: "create_sheet", sheetId: "sheet-q211-fit", number: "Q-211", name: "TECHNICAL ROOM PLAN FIT",
      discipline: "general", group: "Coordination", sortOrder: 811, titleBlock: "ansi_b_mutinybim" },
    { type: "create_view", viewId: "view-q211-fit", name: "Same RTU-1 and level in both options", viewType: "floor_plan",
      crop: { min: { x: 12500, y: 2300 }, max: { x: 17800, y: 7200 } }, props: { level: "Level 2", scale: 50, discipline: "mechanical" } },
    { type: "place_viewport", viewportId: "vp-q211-fit", sheetId: "sheet-q211-fit", viewId: "view-q211-fit", center: { x: 170, y: 162 } },
    { type: "create_text_note", itemId: "note-q211-fit", ownerId: "sheet-q211-fit", at: { x: 25, y: 28 }, width: 290, textSize: 4.1,
      paragraphs: [
        { runs: [{ text: "TWO PLAN REGIONS · ONE FIXED EQUIPMENT BASIS", bold: true }] },
        { runs: [{ text: "TF-A wide and TF-B tight are non-occupancy review regions. They use the same RTU-1, orientation, return inlet and source roof plan." }] },
        { runs: [{ text: "Compare the part's plan footprint and native service envelope. Missing headroom evidence is unmeasurable." }] },
        { runs: [{ text: "Plan evidence only. This does not approve installation, access, routing or code compliance." }] },
      ],
    },
  ];
}
