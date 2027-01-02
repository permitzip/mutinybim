// SPDX-License-Identifier: Apache-2.0
import { VIEW_CATEGORY_LABELS, boxAabb, linkedContextOwner, linkedContextSolids, type Command, type LinkedSurfaceSource, type ViewCategory, type ViewElement } from "@permitzip/bim-kernel";
import { LINKED_SERVICES_SHOWCASE_SOURCE } from "./showcase-linked-trades";

/**
 * G-861 (#444): the ducts, pipes and equipment of a view hidden by category.
 * The two plans draw the model's own runs; the table is what a linked services
 * file draws under each switch, worked by the filter printed 3D views use
 * (`linkedContextSolids`) on G-964's `scripts/bim/services.ifc`.
 */
const SHEET = "sheet-g861-mep-runs-hidden";
const SHOWN = "view-g861-mep-shown";
const HIDDEN = "view-g861-mep-hidden";
const TABLE = "view-g861-mep-table";
export const MEP_HIDDEN_SHOWCASE_SHEET = SHEET;
export const MEP_HIDDEN_SHOWCASE_VIEWS = { shown: SHOWN, hidden: HIDDEN, table: TABLE } as const;

/** What the second plan hides. Duct fittings are a category of their own. */
export const MEP_HIDDEN_CATEGORIES: ViewCategory[] = ["duct", "duct_fitting", "pipe", "air_terminal", "equipment"];
const LINK = LINKED_SERVICES_SHOWCASE_SOURCE.linkId ?? LINKED_SERVICES_SHOWCASE_SOURCE.modelId;
const CROP = { min: { x: 0, y: 0 }, max: { x: 9_000, y: 7_000 } };

/** Each linked object, and whether it draws with nothing hidden, with one switch off, and with every one of them off. */
export function showcaseLinkedMepRows(source: LinkedSurfaceSource = LINKED_SERVICES_SHOWCASE_SOURCE): Record<string, string>[] {
  const everything = boxAabb({ center: { x: 3_000, y: 2_000, z: 1_500 }, halfSize: { x: 4_000, y: 3_000, z: 2_000 }, rotationDeg: 0 });
  const drawn = (hiddenCategories: ViewCategory[]) => {
    const props: ViewElement["props"] = { references: { [LINK]: { visible: true, halftone: true } }, hiddenCategories };
    const owners = new Set(linkedContextSolids([source], { props }, everything).map((s) => s.owner));
    return (el: LinkedSurfaceSource["elements"][number]) => (owners.has(linkedContextOwner(source, el)) ? "Draws" : "Left out");
  };
  const [shown, pipe, both, all] = [drawn([]), drawn(["pipe"]), drawn(["duct", "pipe"]), drawn(MEP_HIDDEN_CATEGORIES)];
  return source.elements.map((el) => ({ name: el.name, ifcClass: el.ifcClass, shown: shown(el), pipe: pipe(el), both: both(el), all: all(el) }));
}

const COLUMNS = [
  { key: "name", label: "NAME IN THE LINKED FILE" },
  { key: "ifcClass", label: "IFC CLASS" },
  { key: "shown", label: "NOTHING HIDDEN" },
  { key: "pipe", label: "PIPE HIDDEN" },
  { key: "both", label: "DUCT AND PIPE HIDDEN" },
  { key: "all", label: "ALL FIVE HIDDEN" },
];

/** Sheet G-861: the same plan with its MEP work and without it, and what a linked file does under the same switches. */
export function showcaseMepRunsHiddenSheet(): Command[] {
  const view = (viewId: string, name: string, hidden: ViewCategory[] = []): Command => ({
    type: "create_view", viewId, name, viewType: "floor_plan", crop: CROP,
    props: { discipline: "mechanical", level: "L1", hideUnplacedMarks: true, showClearanceOutlines: false, hiddenCategories: ["grids", "run_labels", "part_marks", "space_labels", "opening_tags", "explicit_tags", ...hidden] },
  });
  const table = "Linked services: what each switch leaves out";
  return [
    view(SHOWN, "Ducts, pipes and equipment shown"),
    view(HIDDEN, "Ducts, pipes and equipment hidden", MEP_HIDDEN_CATEGORIES),
    {
      type: "create_view", viewId: TABLE, name: table, viewType: "schedule",
      props: {
        discipline: "general",
        scheduleV2: {
          name: table,
          source: { kind: "static", columns: COLUMNS.map((c) => ({ ...c })), rows: showcaseLinkedMepRows() },
          columns: COLUMNS.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.2, emptyText: "—" },
          footerNotes: ["IFCFLOWSEGMENT can be a duct, a pipe or a conduit, so it goes only with both switches off. IFCFLOWTERMINAL also covers lights and devices."],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-861", name: "MEP RUNS HIDDEN BY CATEGORY", discipline: "general", group: "General", sortOrder: 861, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g861-mep-hidden", ownerId: SHEET, at: { x: 19, y: 19 }, width: 318, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: DUCTS, PIPES AND EQUIPMENT HIDDEN BY CATEGORY, FOR A LINKED FILE TOO", bold: true }] },
        { runs: [{ text: `Plan 2 hides ${MEP_HIDDEN_CATEGORIES.map((c) => VIEW_CATEGORY_LABELS[c]).join(", ")}. Conduit draws under ${VIEW_CATEGORY_LABELS.pipe}. Panels, devices and lights have switches of their own and stay. The same switches now cover a linked IFC file.` }] },
        { runs: [{ text: `For Plan 2, use documents.setView(ctx, view, { hide: ${JSON.stringify(MEP_HIDDEN_CATEGORIES)} }). The hide-mep-runs example leaves air terminals visible. Keep its letter case and add "air_terminal" in lowercase.` }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g861-shown", sheetId: SHEET, viewId: SHOWN, center: { x: 92, y: 98 }, scale: 75, northArrowOffsetMm: { x: -10, y: 0 } },
    { type: "place_viewport", viewportId: "vp-g861-hidden", sheetId: SHEET, viewId: HIDDEN, center: { x: 250, y: 98 }, scale: 75, northArrowOffsetMm: { x: -10, y: 0 } },
    { type: "place_viewport", viewportId: "vp-g861-table", sheetId: SHEET, viewId: TABLE, center: { x: 180, y: 206 }, title: "none" },
  ];
}
