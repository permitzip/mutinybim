// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, east of the P-001 fitting rules.
const X0 = 300_000;
const Y0 = 250_000;
const pvc = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const });

export const DOUBLE_FITTINGS_SYSTEM = "sys-p105-double-fittings";
export const DOUBLE_FITTINGS_SHEET = "sheet-p105";
export const DOUBLE_FITTINGS_VIEW = "view-p105-double-fittings";
export const DOUBLE_FITTINGS_VIEWPORT = "vp-p105-double-fittings";
export const DOUBLE_FITTINGS_GROUP = "group-p105-double-fittings";
/** The 2" stack the back-to-back lavatory arms share, the 4" stack the back-to-back water closet arms share, and the level drain with two laterals. */
export const DOUBLE_LAV_STACK = "p105-lav-stack";
export const DOUBLE_WC_STACK = "p105-wc-stack";
export const DOUBLE_DRAIN = "p105-drain";

const SYSTEM = { id: DOUBLE_FITTINGS_SYSTEM, kind: "sanitary" as const, name: "Double fittings demo" };
const BASE = { type: "route_run" as const, levelId: "L1", domain: "pipe" as const, system: SYSTEM };
const LAV_AT = pt(X0, Y0);
const WC_AT = pt(X0 + 10 * FT, Y0);

/**
 * P-105: back-to-back fixtures sharing one point on a run (#1176), made with
 * the commands a script sends (`routes.branch` twice, from opposite sides at
 * the same point). Two 1-1/4" lavatory arms meet a 2" stack at one height and
 * share a double sanitary tee; two 3" water closet arms share a 4" stack
 * through the long-turn double fixture fitting the second route asks for; two
 * 2" laterals meet a sloped 4" drain at one point through a double wye. Each
 * arm ends capped where its fixture would connect. Synthetic, on its own
 * system, far outside the campus and hidden in every other view.
 */
export function showcaseDoubleFittingRuns(): readonly Command[] {
  const stack = (idPrefix: string, at: { x: number; y: number }, inches: number): Command => ({
    ...BASE,
    idPrefix,
    size: pvc(inches),
    elevationMm: -4 * FT,
    points: [{ ...at, elevationMm: -4 * FT }, { ...at, elevationMm: 3 * FT }],
  });
  // An arm `armFt` east (+) or west (-) of a stack, falling 1/4" per ft into it so both arms of a pair reach it at the same height.
  const arm = (idPrefix: string, stackId: string, at: { x: number; y: number }, inches: number, armFt: number, extra: Partial<Extract<Command, { type: "route_run" }>> = {}): Command => ({
    ...BASE,
    idPrefix,
    size: pvc(inches),
    elevationMm: -1 * FT + Math.abs(armFt) * 0.25 * IN,
    slopeInPerFt: 0.25,
    from: { kind: "run_branch", segmentId: `${stackId}-s1` },
    points: [at, pt(at.x + armFt * FT, at.y)],
    capEnd: true,
    ...extra,
  });
  const lateral = (idPrefix: string, side: 1 | -1): Command => ({
    ...BASE,
    idPrefix,
    size: pvc(2),
    from: { kind: "run_branch", segmentId: `${DOUBLE_DRAIN}-s1`, angleDeg: 45 },
    points: [pt(X0 + 4 * FT, Y0 - 8 * FT), pt(X0 + 4 * FT - 3 * FT, Y0 - 8 * FT + side * 3 * FT)],
    capEnd: true,
  });
  return [
    stack(DOUBLE_LAV_STACK, LAV_AT, 2),
    arm("p105-lav-e", DOUBLE_LAV_STACK, LAV_AT, 1.25, 2),
    // Opposite the first at the same height: the sanitary tee becomes a double sanitary tee.
    arm("p105-lav-w", DOUBLE_LAV_STACK, LAV_AT, 1.25, -2),
    stack(DOUBLE_WC_STACK, WC_AT, 4),
    arm("p105-wc-e", DOUBLE_WC_STACK, WC_AT, 3, 2),
    // Back-to-back water closets: the long-turn double fixture fitting (IPC 706.3 keeps them off a double sanitary tee this close).
    arm("p105-wc-w", DOUBLE_WC_STACK, WC_AT, 3, -2, { fittings: { drain_branch_hv: { family: "dwv.double_fixture_fitting" } } }),
    { ...BASE, idPrefix: DOUBLE_DRAIN, size: pvc(4), elevationMm: -2 * FT, slopeInPerFt: 0.25, flow: "with_points", points: [pt(X0 - 2 * FT, Y0 - 8 * FT), pt(X0 + 14 * FT, Y0 - 8 * FT)] },
    lateral("p105-lat-n", 1),
    // Opposite the first at the same point, also at 45°: a double wye.
    lateral("p105-lat-s", -1),
  ];
}

/** The note, the view and its viewport on P-105, with every element kept to that one view. Run after `showcaseDoubleFittingRuns`. */
export function showcaseDoubleFittingSheet(model: ModelState): readonly Command[] {
  const ids = [
    ...Object.values(model.elements)
      .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && /^p105-/.test(el.id))
      .map((el) => el.id),
    "p105-lav-stack-co",
    "p105-wc-stack-co",
  ];
  return [
    // IPC 708.1.5: a cleanout near the base of each stack, 1 ft up, below the double fitting.
    { type: "place_run_accessory", accessoryId: "p105-lav-stack-co", segmentId: `${DOUBLE_LAV_STACK}-s1`, atMm: Math.round(1 * FT), family: "dwv.cleanout_tee" },
    { type: "place_run_accessory", accessoryId: "p105-wc-stack-co", segmentId: `${DOUBLE_WC_STACK}-s1`, atMm: Math.round(1 * FT), family: "dwv.cleanout_tee" },
    { type: "create_group", groupId: DOUBLE_FITTINGS_GROUP, name: "P-105 Double Fittings", description: "Back-to-back branches on one double fitting, shown only on P-105.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: DOUBLE_FITTINGS_GROUP },
    { type: "create_sheet", sheetId: DOUBLE_FITTINGS_SHEET, number: "P-105", name: "BACK-TO-BACK FIXTURES ON DOUBLE FITTINGS", discipline: "plumbing", group: "Plumbing", sortOrder: 604 },
    {
      type: "create_view",
      viewId: DOUBLE_FITTINGS_VIEW,
      name: "Double fittings",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 4 * FT, Y0 - 13 * FT), max: pt(X0 + 15 * FT, Y0 + 3 * FT) },
      props: { level: "Level 1", discipline: "plumbing", scale: 24, viewBottomMm: Math.round(-5 * FT), viewDepthMm: Math.round(1 * FT), showLineCodes: false, groupDisplay: { [DOUBLE_FITTINGS_GROUP]: "show" } },
    },
    // Size and slope on every arm and lateral, read from the pipes.
    ...[
      { id: "lav-e", element: "p105-lav-e-s1", at: pt(X0 + 1.2 * FT, Y0 + 1.6 * FT) },
      { id: "lav-w", element: "p105-lav-w-s1", at: pt(X0 - 2.8 * FT, Y0 + 1.6 * FT) },
      { id: "wc-e", element: "p105-wc-e-s1", at: pt(X0 + 11.2 * FT, Y0 + 1.6 * FT) },
      { id: "wc-w", element: "p105-wc-w-s1", at: pt(X0 + 7.2 * FT, Y0 + 1.6 * FT) },
      { id: "lat-n", element: "p105-lat-n-s1", at: pt(X0 + 0.5 * FT, Y0 - 4.5 * FT) },
      { id: "lat-s", element: "p105-lat-s-s1", at: pt(X0 + 0.5 * FT, Y0 - 11.5 * FT) },
      { id: "drain", element: `${DOUBLE_DRAIN}-s1`, at: pt(X0 + 9 * FT, Y0 - 10 * FT) },
    ].map(({ id, element, at }): Command => ({
      type: "add_drawing_item", itemId: `tag-p105-${id}`, ownerId: DOUBLE_FITTINGS_VIEW, shape: "tag", points: [at],
      tag: { elementId: element, template: "fields", fields: ["pipe.size", "pipe.slope"], leader: true, anchorT: 0.6, mask: true },
    })),
    { type: "place_viewport", viewportId: DOUBLE_FITTINGS_VIEWPORT, sheetId: DOUBLE_FITTINGS_SHEET, viewId: DOUBLE_FITTINGS_VIEW, center: { x: 330, y: 330 }, scale: 24 },
    // The lavatory pair close up: the double sanitary tee on its stack, both arms and their caps.
    {
      type: "create_view",
      viewId: `${DOUBLE_FITTINGS_VIEW}-lav`,
      name: "Double sanitary tee, enlarged",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 2.6 * FT, Y0 - 1.4 * FT), max: pt(X0 + 2.6 * FT, Y0 + 1.4 * FT) },
      props: { level: "Level 1", discipline: "plumbing", scale: 6, viewBottomMm: Math.round(-5 * FT), viewDepthMm: Math.round(1 * FT), showLineCodes: false, groupDisplay: { [DOUBLE_FITTINGS_GROUP]: "show" } },
    },
    { type: "place_viewport", viewportId: `${DOUBLE_FITTINGS_VIEWPORT}-lav`, sheetId: DOUBLE_FITTINGS_SHEET, viewId: `${DOUBLE_FITTINGS_VIEW}-lav`, center: { x: 720, y: 330 }, scale: 6 },
    {
      type: "create_text_note",
      itemId: "note-p105-double-fittings",
      ownerId: DOUBLE_FITTINGS_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: BACK-TO-BACK FIXTURES ON DOUBLE FITTINGS (PLAN BELOW)", bold: true }] },
        { runs: [{ text: "Back-to-back fixtures across a wall drain into one stack at the same height. Each arm is routed with routes.branch. The second one leaves the opposite side of the stack at the same point as the first, so the sanitary tee becomes one double fitting with an opening on each side." }] },
        { runs: [{ text: "1. LAVATORIES (LEFT). Two 1-1/4\" arms reach the 2\" stack 2 ft either side at the same height and share a double sanitary tee. Both traps vent at the stack: each is measured to that common vent (IPC 908.2, Table 909.1)." }] },
        { runs: [{ text: "2. WATER CLOSETS (RIGHT). Two 3\" arms reach the 4\" stack through a double fixture fitting, the long-turn pattern asked for with fittings. A short-pattern double sanitary tee may not take back-to-back water closets this close (IPC 706.3), and the common-vent rule reports it." }] },
        { runs: [{ text: "3. DOUBLE WYE (BELOW). Two 2\" laterals join the sloped 4\" drain at one point from opposite sides, both at 45° in the direction of flow." }] },
        { runs: [{ text: "A second branch on the same side, a third, or one a little higher is still refused as an overlap, and the refusal says how far apart they are. Taking one arm off leaves the single fitting the other needs. The dwv-fitting-rules script does the same with two lavatories in a demo copy." }] },
      ],
    },
  ];
}
