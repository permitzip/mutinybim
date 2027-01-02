// SPDX-License-Identifier: Apache-2.0
import { boxAabb, linkedContextOwner, linkedContextSolids, type Command, type CropBox3d, type LinkedSurfaceSource, type ViewElement } from "@permitzip/bim-kernel";
import { LINKED_ROOMS_SHOWCASE_SOURCE } from "./showcase-linked-rooms";

/**
 * G-860 (#443): "Doors and windows" hidden in a view leaves out the doors and
 * windows of a linked IFC file as well as our own, swings included. The linked
 * file is G-913's `scripts/bim/rooms.ifc`. The table is worked by the filter
 * printed 3D views use (`linkedContextSolids`). The two plans draw the file
 * where the host links it (the `showcase-ifc` MCP server); a host without the
 * file leaves them empty.
 */
const SHEET = "sheet-g860-linked-doors-hidden";
const SHOWN = "view-g860-linked-doors-shown";
const HIDDEN = "view-g860-linked-doors-hidden";
const TABLE = "view-g860-linked-doors-table";
export const LINKED_DOORS_SHOWCASE_SHEET = SHEET;
export const LINKED_DOORS_SHOWCASE_VIEWS = { shown: SHOWN, hidden: HIDDEN, table: TABLE } as const;

const LINK = LINKED_ROOMS_SHOWCASE_SOURCE.linkId ?? LINKED_ROOMS_SHOWCASE_SOURCE.modelId;
const CROP: CropBox3d = { center: { x: -53_000, y: 62_850, z: 1_400 }, halfSize: { x: 7_600, y: 3_600, z: 1_800 }, rotationDeg: 0 };
const AS_LINKED = { [LINK]: { visible: true, halftone: true } };

/** Each linked wall, door and window, and whether it draws with the category shown, hidden, and hidden while the link itself keeps its windows. */
export function showcaseLinkedDoorRows(source: LinkedSurfaceSource = LINKED_ROOMS_SHOWCASE_SOURCE): Record<string, string>[] {
  const drawn = (props: ViewElement["props"]) => {
    const owners = new Set(linkedContextSolids([source], { props }, boxAabb(CROP)).map((s) => s.owner));
    return (el: LinkedSurfaceSource["elements"][number]) => (owners.has(linkedContextOwner(source, el)) ? "Draws" : "Left out");
  };
  const shown = drawn({ references: AS_LINKED });
  const hidden = drawn({ references: AS_LINKED, hiddenCategories: ["doors_windows"] });
  const kept = drawn({ references: { [LINK]: { visible: true, halftone: true, categories: { IFCWINDOW: { visible: true } } } }, hiddenCategories: ["doors_windows"] });
  return source.elements
    .filter((el) => ["IFCWALL", "IFCDOOR", "IFCWINDOW"].includes(el.ifcClass))
    .map((el) => ({ name: el.name, ifcClass: el.ifcClass, shown: shown(el), hidden: hidden(el), kept: kept(el) }));
}

const COLUMNS = [
  { key: "name", label: "NAME IN THE FILE" },
  { key: "ifcClass", label: "IFC CLASS" },
  { key: "shown", label: "VIEW 1: SHOWN" },
  { key: "hidden", label: "VIEW 2: DOORS AND WINDOWS HIDDEN" },
  { key: "kept", label: "HIDDEN, BUT THE LINK SHOWS WINDOWS" },
];

/** Sheet G-860: the linked rooms with their doors and windows, without them, and what each setting draws. */
export function showcaseLinkedDoorsHiddenSheet(): Command[] {
  const view = (viewId: string, name: string, hidden: boolean): Command => ({
    type: "create_view", viewId, name, viewType: "floor_plan",
    crop: { min: { x: CROP.center.x - CROP.halfSize.x, y: CROP.center.y - CROP.halfSize.y }, max: { x: CROP.center.x + CROP.halfSize.x, y: CROP.center.y + CROP.halfSize.y } },
    props: { discipline: "architecture", level: "L1", references: AS_LINKED, ...(hidden ? { hiddenCategories: ["doors_windows" as const] } : {}) },
  });
  const table = "Linked doors and windows: what each view draws";
  return [
    view(SHOWN, "Linked classrooms, doors and windows shown", false),
    view(HIDDEN, "Linked classrooms, doors and windows hidden", true),
    {
      type: "create_view", viewId: TABLE, name: table, viewType: "schedule",
      props: {
        discipline: "architecture",
        scheduleV2: {
          name: table,
          source: { kind: "static", columns: COLUMNS.map((c) => ({ ...c })), rows: showcaseLinkedDoorRows() },
          columns: COLUMNS.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.2, emptyText: "—" },
          footerNotes: ["Worked by the filter the print uses. A setting on the linked model itself for one IFC class wins over the view's category."],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-860", name: "LINKED DOORS HIDDEN BY CATEGORY", discipline: "general", group: "General", sortOrder: 860, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g860-linked-doors", ownerId: SHEET, at: { x: 19, y: 21 }, width: 318, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: DOORS AND WINDOWS HIDDEN IN A VIEW, FOR A LINKED FILE TOO", bold: true }] },
        { runs: [{ text: "Hiding Doors and windows in a view leaves out the doors and windows of a linked IFC file with our own, swings included, on plans, on screen and in 3D. The walls and their openings stay. Show the category again and they return. Other views don't change." }] },
        { runs: [{ text: "Script: documents.setView(ctx, view, { hide: [\"doors_windows\"] }). Use the exact letter case in the hide-doors-and-windows example." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g860-shown", sheetId: SHEET, viewId: SHOWN, center: { x: 87, y: 95 }, scale: 120, northArrowOffsetMm: { x: -25, y: 0 } },
    { type: "place_viewport", viewportId: "vp-g860-hidden", sheetId: SHEET, viewId: HIDDEN, center: { x: 246, y: 95 }, scale: 120, northArrowOffsetMm: { x: -25, y: 0 } },
    { type: "place_viewport", viewportId: "vp-g860-table", sheetId: SHEET, viewId: TABLE, center: { x: 180, y: 200 }, title: "none" },
  ];
}
