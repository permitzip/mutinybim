// SPDX-License-Identifier: Apache-2.0
import { type Command, type ModelState } from "@permitzip/bim-kernel";

const FT = 304.8;
const pt = (xFt: number, yFt = 0) => ({ x: 1_020_000 + xFt * FT, y: 760_000 + yFt * FT });
const SHEET = "sheet-p177";
const GROUP = "group-p177-route-ids";
/** P-177's own pipes, kept off the P-001 legend. */
export const ROUTE_ID_SYSTEM = "sys-p177-two-pipes";

/** P-177 (#583): two routes named by their own ids, and a later step that resizes the first by that id. */
export function showcaseRouteIdRuns(): readonly Command[] {
  const route = (id: string, y: number): Command => ({
    type: "route_run", idPrefix: id, levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 25.4, material: "copper" },
    system: { id: ROUTE_ID_SYSTEM, kind: "domestic_cold_water", name: "P-177 two pipes demo" }, elevationMm: 300, points: [pt(0, y), pt(20, y)],
  });
  return [
    route("p177-supply", 6),
    route("p177-spare", 0),
    { type: "resize_run", segmentId: "p177-supply-s1", profile: { shape: "pipe", nominalMm: 50.8, material: "copper" } },
  ];
}

export function showcaseRouteIdSheet(model: ModelState): readonly Command[] {
  const ids = Object.values(model.elements).filter((e) => (e.kind === "run_segment" || e.kind === "run_fitting") && e.systemId === ROUTE_ID_SYSTEM).map((e) => e.id);
  return [
    { type: "create_group", groupId: GROUP, name: "P-177 Route Ids", description: "Shown only on P-177.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: GROUP },
    { type: "create_view", viewId: "view-p177-plan", name: "Two routes with their own ids · plan", viewType: "floor_plan", crop: { min: pt(-2, -3), max: pt(22, 9) }, props: { discipline: "plumbing", level: "Level 1", scale: 32, groupDisplay: { [GROUP]: "show" } } },
    { type: "create_sheet", sheetId: SHEET, number: "P-177", name: "REFERRING TO A ROUTE AGAIN", discipline: "plumbing", group: "Plumbing", sortOrder: 677 },
    { type: "place_viewport", viewportId: "vp-p177-plan", sheetId: SHEET, viewId: "view-p177-plan", center: { x: 360, y: 300 }, scale: 32 },
    {
      type: "create_text_note", itemId: "note-p177-route-ids", ownerId: SHEET, at: { x: 45, y: 40 }, width: 600,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: REFERRING TO A ROUTE AGAIN BY ITS OWN ID", bold: true }] },
        { runs: [{ text: "Both pipes were routed 1 in. with their own ids. A later step resized the top one to 2 in. by its id, and the other is untouched." }] },
        { runs: [{ text: "An id you give reads the same in every preview. An id already in the model is refused. Ids made for you change with the script, its values or the model." }] },
      ],
    },
  ];
}
