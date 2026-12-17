// SPDX-License-Identifier: Apache-2.0
import { builtinPartType, planAutoTags, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * E-106: an electrical room under steel framing, drawn three ways on one
 * sheet. Panel LP-E106 hangs on the room's north wall with its NEC 110.26
 * working space drawn dashed in front of it and named inside.
 *
 * - The power plan (electrical, 1/8" = 1'-0") tags the panel with
 *   `planAutoTags`, the placement `documents.autoTag` uses, leaders always.
 *   The nearest spot below the panel sits on the working space's name, so the
 *   tag moves off the plan's own words on its leader.
 * - The mechanical plan shows the beams halftone, without their sizes.
 * - The framing plan (structure) prints each beam's size.
 *
 * Synthetic, far outside the campus, in its own group shown only on these
 * plans. Walls only, no room, so the campus photometrics are unchanged.
 */
const FT = 304.8;
const X0 = 520_000;
const Y0 = -520_000;
const at = (xFt: number, yFt: number) => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });

export const DISCIPLINE_LABELS_GROUP = "group-e106-discipline-labels";
export const DISCIPLINE_LABELS_SHEET = "sheet-e106-discipline-labels";
export const DISCIPLINE_LABELS_PANEL = "e106-lp";
export const DISCIPLINE_LABELS_VIEWS = { power: "view-e106-power", mechanical: "view-e106-mechanical", framing: "view-e106-framing" } as const;
export const DISCIPLINE_LABELS_BEAMS = ["e106-b1", "e106-b2"] as const;
const PANEL_TYPE = "builtin:panelboard-125-208-1ph@2";
const WALLS = ["e106-w-s", "e106-w-e", "e106-w-n", "e106-w-w"] as const;

/** The room's walls, its framing and its panel. */
export function showcaseDisciplineLabelsRoom(): readonly Command[] {
  const panelType = builtinPartType(PANEL_TYPE)?.definition as PartTypeDefinition | undefined;
  if (!panelType) throw new Error(`showcase: E-106 needs the Electrical add-on's ${PANEL_TYPE}`);
  const corners = [at(0, 0), at(14, 0), at(14, 10), at(0, 10)];
  const crop = { min: at(-6, -4), max: at(20, 16) };
  const plan = (viewId: string, name: string, discipline: string): Command => ({
    type: "create_view", viewId, name, viewType: "floor_plan", crop,
    props: { level: "Level 2", scale: 96, discipline, groupDisplay: { [DISCIPLINE_LABELS_GROUP]: "show" } },
  });
  const ids = [...WALLS, ...DISCIPLINE_LABELS_BEAMS, DISCIPLINE_LABELS_PANEL];
  return [
    { type: "create_group", groupId: DISCIPLINE_LABELS_GROUP, name: "E-106 Electrical room under framing", description: "An electrical room under steel beams, shown only on E-106.", defaultVisibility: "hide" },
    ...WALLS.map((id, i): Command => ({
      type: "create_element", elementId: id, kind: "wall", levelId: "L2",
      placement: { kind: "line", start: corners[i]!, end: corners[(i + 1) % 4]! },
      size: { thicknessMm: Math.round(6 * 25.4), heightMm: Math.round(9 * FT) },
    })),
    ...DISCIPLINE_LABELS_BEAMS.map((id, i): Command => ({
      type: "create_element", elementId: id, kind: "beam", levelId: "L2", classId: "struct.beam_steel", label: "W16X26",
      values: { "struct.section": "W16X26", mark: `B${i + 1}` },
      placement: { kind: "line", start: at(-1, 3 + 4 * i), end: at(15, 3 + 4 * i) },
    })),
    // On the north wall's inside face, door facing south into the room: its working space is in front of it.
    {
      type: "place_part", partId: DISCIPLINE_LABELS_PANEL, typeId: PANEL_TYPE, partType: panelType, levelId: "L2",
      position: { x: at(4, 0).x, y: at(0, 10).y - Math.round(3 * 25.4) }, offsetMm: Math.round(48 * 25.4), rotationDeg: 180, mark: "LP-E106",
      host: { kind: "wall_face", elementId: "e106-w-n", stationMm: Math.round(10 * FT), side: 1 },
    },
    { type: "assign_elements_to_group", groupId: DISCIPLINE_LABELS_GROUP, ids },
    plan(DISCIPLINE_LABELS_VIEWS.power, "E-106 Power", "electrical"),
    plan(DISCIPLINE_LABELS_VIEWS.mechanical, "E-106 Mechanical", "mechanical"),
    plan(DISCIPLINE_LABELS_VIEWS.framing, "E-106 Framing", "structure"),
  ];
}

/** The panel's tag on the power plan, by the placement documents.autoTag uses; the sheet with the three plans. */
export function showcaseDisciplineLabelsSheet(model: ModelState): readonly Command[] {
  const view = DISCIPLINE_LABELS_VIEWS.power;
  const plan = planAutoTags(model, view, { categories: ["equipment"], idPrefix: "tag-e106", onlyElementIds: new Set([DISCIPLINE_LABELS_PANEL]), leader: "always" });
  if (plan.items.length !== 1) throw new Error(`showcase: E-106 panel left untagged: ${plan.skipped.map((s) => `${s.elementId} (${s.reason})`).join("; ")}`);
  const crossing = plan.items.filter((i) => i.crosses !== undefined);
  if (crossing.length > 0) throw new Error(`showcase: E-106 panel tag sits on ${crossing.flatMap((i) => i.crosses!).join(", ")}`);
  return [
    { type: "batch_documents", label: "Tag E-106 panel", commands: plan.items.map((item) => ({ type: "add_drawing_item", itemId: item.itemId, ownerId: view, shape: "tag", points: [item.at], tag: item.tag })) },
    { type: "create_sheet", sheetId: DISCIPLINE_LABELS_SHEET, number: "E-106", name: "TAGS AND REFERENCE LABELS", discipline: "electrical", group: "Electrical", sortOrder: 507 },
    { type: "place_viewport", viewportId: "vp-e106-power", sheetId: DISCIPLINE_LABELS_SHEET, viewId: DISCIPLINE_LABELS_VIEWS.power, center: { x: 160, y: 230 } },
    { type: "place_viewport", viewportId: "vp-e106-mechanical", sheetId: DISCIPLINE_LABELS_SHEET, viewId: DISCIPLINE_LABELS_VIEWS.mechanical, center: { x: 360, y: 230 } },
    { type: "place_viewport", viewportId: "vp-e106-framing", sheetId: DISCIPLINE_LABELS_SHEET, viewId: DISCIPLINE_LABELS_VIEWS.framing, center: { x: 560, y: 230 } },
    {
      type: "create_text_note", itemId: "note-e106", ownerId: DISCIPLINE_LABELS_SHEET, at: { x: 60, y: 340 }, width: 600, textSize: 2.35,
      paragraphs: [
        { runs: [{ text: "TAGS AND REFERENCE LABELS ON DISCIPLINE PLANS", bold: true }] },
        { runs: [{ text: "POWER: THE PANEL TAG KEEPS OFF THE WORDS THE PLAN PRINTS ON ITS OWN (THE NEC 110.26 WORKING SPACE NAME) AND MOVES OFF ON ITS LEADER." }] },
        { runs: [{ text: "MECHANICAL: THE STEEL BEAMS DRAW HALFTONE AS THE BUILDING BEHIND THE WORK, WITHOUT THEIR SIZES. FRAMING: THE STRUCTURAL PLAN PRINTS EACH SIZE." }] },
        { runs: [{ text: "A DISCIPLINE PLAN SHOWS ANOTHER DISCIPLINE'S MEMBER LABELS WHEN ASKED: showReferenceDisciplines, OR A CATEGORY OVERRIDE THAT SETS THEIR TONE." }] },
      ],
    },
  ];
}
