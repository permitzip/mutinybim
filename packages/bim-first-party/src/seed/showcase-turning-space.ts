// SPDX-License-Identifier: Apache-2.0
import { floorHolesOnLevel, FLOOR_HOLE_MM, partTravelContact, polygonBounds, spaceOutlines, turningSpace, type Command, type LinkedTravelReads, type ModelState, type TurningSpace } from "@permitzip/bim-kernel";

/**
 * A-1099, second plan: the largest clear circle in two Level 2 rooms, against a sample diameter. The circles and the
 * figures in the note are what `turningSpace` finds in the model; a script gets the same from `building.turningSpace`.
 */
export const TURNING_SPACE_ROOMS = ["sp-201", "sp-202"] as const;
export const TURNING_SPACE_PLAN = "view-a1099-turning-space";
export const TURNING_SPACE_NOTE = "note-a1099-turning-space";
const MAIN_FLOOR = "slab-l2-main";
const SHEET = "sheet-a1099-path-of-travel";
const SAMPLE = { diameterMm: 1525, band: { bottomMm: 50, topMm: 2000 } } as const;

export function showcaseTurningSpaces(model: ModelState, reads: LinkedTravelReads = {}): TurningSpace[] {
  return TURNING_SPACE_ROOMS.filter((id) => model.elements[id]?.kind === "space").map((spaceId) => turningSpace(model, { spaceId, ...SAMPLE }, reads));
}

function lineOf(model: ModelState, r: TurningSpace): string {
  const space = model.elements[r.spaceId];
  const room = space?.kind === "space" ? `${space.number} ${space.name}` : r.spaceId;
  const said = { fits: "FITS", too_small: "TOO SMALL", uncertain: "UNCERTAIN", no_outline: "NO OUTLINE" }[r.result];
  const by = r.limitedBy.map((l) => l.elementId ?? `side ${l.side}`).join(", ");
  return `${room}: ${said}. Largest circle ${Math.floor(r.diameterMm.found)} mm, between ${by}.`;
}

/** HD-1's swing from where it is saved to fully open, as `ctx.partTravelContact` checks it. */
export function doorTravelLine(model: ModelState, reads: LinkedTravelReads = {}): string | null {
  const door = model.elements["showcase-hinge-door"], type = door?.kind === "part" ? model.elements[door.typeId] : undefined;
  const sweep = type?.kind === "part_type" ? type.definition.positions?.find((p) => p.id === "swing")?.sweep : undefined;
  if (door?.kind !== "part" || !sweep) return null;
  const found = partTravelContact(model, door, sweep, 1, reads);
  if (found.kind === "not-checked") return `${door.mark}: NOT CHECKED. ${found.reason}`;
  if (found.kind === "clear") return `${door.mark}: CLEAR to fully open. No linked models.`;
  const said = found.kind === "clear-in-this-model" ? "CLEAR OF THIS MODEL to fully open" : `STOPS at ${Math.floor(found.clearValue * 100)}% open, before ${found.obstacleId}`;
  return `${door.mark}: ${said}. ${found.linkedNotRead ? `Linked models not checked: ${found.linkedNotRead.join(", ")}.` : "No linked models."}`;
}

export function showcaseTurningSpace(model: ModelState, reads: LinkedTravelReads = {}): Command[] {
  const found = showcaseTurningSpaces(model, reads);
  const outlines = TURNING_SPACE_ROOMS.flatMap((id) => {
    const space = model.elements[id];
    return space?.kind === "space" ? spaceOutlines(model.elements, space).flat() : [];
  });
  const bounds = polygonBounds(outlines);
  if (found.length === 0 || !bounds) return [];
  const open = found.some((r) => floorHolesOnLevel(model, r.levelId, SAMPLE.band.topMm).holes.some((h) => h.id === MAIN_FLOOR));
  const swing = doorTravelLine(model, reads);
  return [
    {
      type: "create_view", viewId: TURNING_SPACE_PLAN, name: "Turning space", viewType: "floor_plan",
      crop: { min: { x: bounds.min.x - 600, y: bounds.min.y - 600 }, max: { x: bounds.max.x + 600, y: bounds.max.y + 600 } },
      props: { level: "Level 2", discipline: "architecture", scale: 128, showReferenceDisciplines: [], hiddenCategories: ["grids", "run_labels", "part_marks", "opening_tags"], showClearanceLabels: false },
    },
    ...found.flatMap((r): Command[] => r.centre ? [{
      type: "add_drawing_item", itemId: `a1099-turning-${r.spaceId}`, ownerId: TURNING_SPACE_PLAN, shape: "circle",
      points: [r.centre, { x: r.centre.x + r.diameterMm.found / 2, y: r.centre.y }], lineStyle: { weight: "wide" },
    }] : []),
    { type: "place_viewport", viewportId: "vp-a1099-turning-space", sheetId: SHEET, viewId: TURNING_SPACE_PLAN, center: { x: 270, y: 200 } },
    {
      type: "create_text_note", itemId: TURNING_SPACE_NOTE, ownerId: SHEET, at: { x: 126, y: 34 }, width: 106, textSize: 2.05,
      paragraphs: [
        { runs: [{ text: "TURNING SPACE: LEVEL 2", bold: true }] },
        { runs: [{ text: `Sample input: ${SAMPLE.diameterMm} mm circle, clear from ${SAMPLE.band.bottomMm} mm to 2 m above the floor, linked models included. Layout check only.` }] },
        ...found.map((r) => ({ runs: [{ text: lineOf(model, r) }] })),
        ...(open ? [{ runs: [{ text: `The stair opening in ${MAIN_FLOOR} isn't floor. No circle or route may cross a hole ${FLOOR_HOLE_MM} mm wide or wider.` }] }] : []),
        ...(swing ? [{ runs: [{ text: "DOOR TRAVEL: LEVEL 1", bold: true }] }, { runs: [{ text: swing }] }] : []),
      ],
    },
  ];
}
