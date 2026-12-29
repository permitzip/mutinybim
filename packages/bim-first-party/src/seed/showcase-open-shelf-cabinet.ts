// SPDX-License-Identifier: Apache-2.0
import { resolvedPartSolids, type Command, type ModelState, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { OPEN_SHELF_CABINET_PART_TYPE_ROW, OPEN_SHELF_CABINET_TYPE_ID } from "@permitzip/bim-pack-architecture";

// Far outside the campus and other demos, on its own crop.
const X0 = 1_172_000;
const Y0 = 1_172_000;
const at = (dxMm: number, dyMm: number) => ({ x: Math.round(X0 + dxMm), y: Math.round(Y0 + dyMm) });

export const OPEN_SHELF_CABINET_GROUP = "group-a1172-open-shelf-cabinet";
export const OPEN_SHELF_CABINET_SHEET = "sheet-a1172-open-shelf-cabinet";
export const OPEN_SHELF_CABINET_IDS = {
  resized: "a1172-cab-1",
  control: "a1172-cab-2",
} as const;
export const OPEN_SHELF_CABINET_VIEWS = {
  plan: "view-a1172-plan",
  elevation: "view-a1172-elevation",
  iso: "view-a1172-iso",
} as const;

/**
 * A-1172 (#2823): two copies of the built-in parametric two-bay open-shelf
 * cabinet (`builtin:open-shelf-cabinet@1`). CAB-1 is resized from 1200 mm to
 * 1500 mm wide via `set_parameters` (`scope: "instance"`); CAB-2 stays at
 * 1200 mm and is rotated 30° as an untouched control.
 */
export function showcaseOpenShelfCabinetParts(): readonly Command[] {
  return [
    {
      type: "place_part",
      partId: OPEN_SHELF_CABINET_IDS.resized,
      typeId: OPEN_SHELF_CABINET_TYPE_ID,
      partType: OPEN_SHELF_CABINET_PART_TYPE_ROW.entry.definition,
      levelId: "L1",
      position: at(0, 0),
      rotationDeg: 0,
      mark: "CAB-1",
    },
    {
      type: "place_part",
      partId: OPEN_SHELF_CABINET_IDS.control,
      typeId: OPEN_SHELF_CABINET_TYPE_ID,
      levelId: "L1",
      position: at(0, 2600),
      rotationDeg: 30,
      mark: "CAB-2",
    },
    {
      type: "set_parameters",
      id: OPEN_SHELF_CABINET_IDS.resized,
      scope: "instance",
      values: { width: 1500 },
    },
  ];
}

function receiptLines(model: ModelState, partId: string, heading: string): readonly string[] {
  const part = model.elements[partId];
  if (part?.kind !== "part") return [`${heading}: missing part ${partId}`];
  const type = model.elements[part.typeId];
  if (type?.kind !== "part_type") return [`${heading}: missing type ${part.typeId}`];
  const r = resolvedPartSolids((type as PartTypeElement).definition, (part as PartInstance).values);
  const rows = r.solids.map((s) => {
    const [l = 0, w = 0, t = 0] = s.dimensionsMm ?? [];
    return `${s.id} (${s.name}): ${l} x ${w} x ${t} mm`;
  });
  const totals = r.byThickness.map((g) => `${g.thicknessMm} mm: ${g.count} boards, ${g.areaM2.toFixed(6)} m2`).join("; ");
  return [
    `${heading} — ${r.solids.length} boards, ${r.overlaps.length} overlaps, rot ${part.rotationDeg} deg`,
    ...rows,
    `Stock area (before kerf/nesting): ${totals}`,
  ];
}

/** Group, native plan, front elevation, locked isometric and geometry-backed panel receipt on A-1172. */
export function showcaseOpenShelfCabinetSheet(model: ModelState): readonly Command[] {
  const groupId = OPEN_SHELF_CABINET_GROUP;
  const show = { groupDisplay: { [groupId]: "show" as const } };
  const cab1Lines = receiptLines(model, OPEN_SHELF_CABINET_IDS.resized, "CAB-1 (1500 mm wide)");
  const cab2Lines = receiptLines(model, OPEN_SHELF_CABINET_IDS.control, "CAB-2 control (1200 mm wide)");
  return [
    {
      type: "create_group",
      groupId,
      name: "A-1172 Open-Shelf Cabinet",
      description: "Editable two-bay open-shelf cabinets (CAB-1 resized to 1500 mm, CAB-2 rotated control at 1200 mm); shown only on A-1172.",
      defaultVisibility: "hide",
    },
    { type: "assign_elements_to_group", ids: [OPEN_SHELF_CABINET_IDS.resized, OPEN_SHELF_CABINET_IDS.control], groupId },
    {
      type: "create_view",
      viewId: OPEN_SHELF_CABINET_VIEWS.plan,
      name: "Open-shelf cabinets — Plan",
      viewType: "floor_plan",
      crop: { min: at(-800, -1200), max: at(800, 3800) },
      props: { ...show, level: "Level 1", discipline: "architecture", scale: 20 },
    },
    {
      type: "create_view",
      viewId: OPEN_SHELF_CABINET_VIEWS.elevation,
      name: "CAB-1 — Front elevation",
      viewType: "elevation",
      crop: { min: { x: 0, y: -100 }, max: { x: 2400, y: 1200 } },
      props: {
        ...show,
        discipline: "architecture",
        scale: 20,
        section: { start: at(900, -1200), end: at(900, 1200), depthMm: 1600, direction: 1, referencingViewId: OPEN_SHELF_CABINET_VIEWS.plan },
      },
    },
    {
      type: "create_3d_view",
      viewId: OPEN_SHELF_CABINET_VIEWS.iso,
      name: "CAB-1 — Locked isometric",
      cropBox: { center: { ...at(0, 0), z: 450 }, halfSize: { x: 600, y: 1000, z: 600 }, rotationDeg: 0 },
      lookFrom: "south_east",
      projection: "orthographic",
      showCropBox: false,
    },
    {
      type: "set_view_properties",
      viewId: OPEN_SHELF_CABINET_VIEWS.iso,
      props: { ...show, discipline: "architecture", detailLevel: "fine", scale: 20 },
    },
    {
      type: "set_view_properties",
      viewId: OPEN_SHELF_CABINET_VIEWS.iso,
      props: { locked: true },
    },
    {
      type: "create_sheet",
      sheetId: OPEN_SHELF_CABINET_SHEET,
      number: "A-1172",
      name: "OPEN-SHELF CABINET & PANEL RECEIPT",
      discipline: "architecture",
      group: "Architectural",
      sortOrder: 1172,
    },
    { type: "place_viewport", viewportId: "vp-a1172-plan", sheetId: OPEN_SHELF_CABINET_SHEET, viewId: OPEN_SHELF_CABINET_VIEWS.plan, center: { x: 170, y: 220 }, scale: 20 },
    { type: "place_viewport", viewportId: "vp-a1172-elevation", sheetId: OPEN_SHELF_CABINET_SHEET, viewId: OPEN_SHELF_CABINET_VIEWS.elevation, center: { x: 430, y: 210 }, scale: 20 },
    { type: "place_viewport", viewportId: "vp-a1172-iso", sheetId: OPEN_SHELF_CABINET_SHEET, viewId: OPEN_SHELF_CABINET_VIEWS.iso, center: { x: 680, y: 210 }, scale: 20 },
    {
      type: "create_text_note",
      itemId: "note-a1172-cab1",
      ownerId: OPEN_SHELF_CABINET_SHEET,
      at: { x: 45, y: 380 },
      width: 350,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "GEOMETRY-BACKED PANEL RECEIPT — CAB-1 (EDITED)", bold: true }] },
        ...cab1Lines.map((text) => ({ runs: [{ text }] })),
      ],
    },
    {
      type: "create_text_note",
      itemId: "note-a1172-cab2",
      ownerId: OPEN_SHELF_CABINET_SHEET,
      at: { x: 425, y: 380 },
      width: 350,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "GEOMETRY-BACKED PANEL RECEIPT — CAB-2 (CONTROL)", bold: true }] },
        ...cab2Lines.map((text) => ({ runs: [{ text }] })),
        { runs: [{ text: "Refused before save: width 54 mm (0 mm shelf) and 53 mm (-0.5 mm shelf). Script: parts.solids / example open-shelf-cabinet." }] },
      ],
    },
  ];
}
