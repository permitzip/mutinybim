// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });
const FT = 304.8;
const IN = 25.4;
// Far outside the campus, north of the P-104 moved stacks.
const X0 = 270_000;
const Y0 = 274_000;

export const VENT_DEAD_LEG_SYSTEM = "sys-p105-vent-dead-leg";
export const VENT_DEAD_LEG_DRAIN_SYSTEM = "sys-p105-drain";
/** The riser trimmed back to its tee, now an elbow. */
export const VENT_DEAD_LEG_TRIMMED = "p105-vtr";
export const VENT_DEAD_LEG_SHEET = "sheet-p105";
export const VENT_DEAD_LEG_PLAN = "view-p105-vent-dead-leg";
export const VENT_DEAD_LEG_ELEVATION = "view-p105-vent-dead-leg-elev";
/** Heights above Level 2: the riser's top, the header tee, the capped foot of the dead leg and the drain the header vents. */
export const VENT_DEAD_LEG_TOP_MM = 9 * FT;
export const VENT_DEAD_LEG_TEE_MM = 5 * FT;
export const VENT_DEAD_LEG_FOOT_MM = 2 * FT;
const DRAIN_MM = -1 * FT;

const VENT = { id: VENT_DEAD_LEG_SYSTEM, kind: "vent" as const, name: "Vent dead leg demo" };
const DRAIN = { id: VENT_DEAD_LEG_DRAIN_SYSTEM, kind: "sanitary" as const, name: "Vent dead leg demo drain" };
const pipe = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const });
const RISERS: readonly (readonly [string, number])[] = [[VENT_DEAD_LEG_TRIMMED, 0]];
const riserAt = (stationFt: number) => pt(X0 + stationFt * FT, Y0);

/**
 * P-105: a 3" PVC vent-through-roof riser on Level 2 with a header tee 5 ft
 * up; the header runs 6 ft east and drops to the 3" drain under the floor it
 * vents. As drawn, the riser runs on below the tee as a capped dead leg down
 * to 2 ft with nothing under it. Synthetic, on its own systems, far outside
 * the campus and hidden in every other view. This step draws it as found;
 * `showcaseVentDeadLegTrim` fixes it in the next edit, so the Showcase only
 * ever shows the trimmed result (the as-found leg lives in the example and
 * the kernel tests).
 */
export function showcaseVentDeadLegRuns(): readonly Command[] {
  return RISERS.flatMap(([prefix, station]): Command[] => {
    const at = riserAt(station);
    const drainX = at.x + 6 * FT;
    return [
      { type: "route_run", idPrefix: `${prefix}-riser`, levelId: "L2", domain: "pipe", size: pipe(3), system: VENT, elevationMm: VENT_DEAD_LEG_TOP_MM, points: [{ ...at, elevationMm: VENT_DEAD_LEG_TOP_MM }, { ...at, elevationMm: VENT_DEAD_LEG_FOOT_MM }], capEnd: true },
      { type: "route_run", idPrefix: `${prefix}-drain`, levelId: "L2", domain: "pipe", size: pipe(3), system: DRAIN, elevationMm: DRAIN_MM, slopeInPerFt: 0.25, flow: "with_points", points: [pt(drainX, at.y + 3 * FT), pt(drainX, at.y - 3 * FT)] },
      // The header: up off the drain's top, then west into the riser, where it takes a tee.
      { type: "route_run", idPrefix: `${prefix}-header`, levelId: "L2", domain: "pipe", size: pipe(3), system: VENT, elevationMm: VENT_DEAD_LEG_TEE_MM, from: { kind: "run_branch", segmentId: `${prefix}-drain-s1`, face: "top" }, points: [pt(drainX, at.y), at], to: { kind: "run_branch", segmentId: `${prefix}-riser-s1` } },
    ];
  });
}

/**
 * The fix, with the kernel's own command (what `routes.trimExtend` with
 * `mode: "axis"` and `toFitting` sends): the riser is trimmed back to its
 * tee, which becomes an elbow, and the leg's cap goes. Run after
 * `showcaseVentDeadLegRuns`.
 */
export function showcaseVentDeadLegTrim(model: ModelState): readonly Command[] {
  const riser = model.elements[`${VENT_DEAD_LEG_TRIMMED}-riser-s1`];
  const tee = riser?.kind === "run_segment" ? riser.branches[0] : undefined;
  if (!tee) throw new Error(`showcase: ${VENT_DEAD_LEG_TRIMMED} has no header tee to trim back to`);
  return [{ type: "trim_extend_runs", mode: "axis", primaryId: `${VENT_DEAD_LEG_TRIMMED}-riser-s1`, toFittingId: tee, idPrefix: `${VENT_DEAD_LEG_TRIMMED}-trim` }];
}

/** The sheet, its plan, its elevation and its note, with every piece kept to those views. Run after `showcaseVentDeadLegTrim`. */
export function showcaseVentDeadLegSheet(model: ModelState): readonly Command[] {
  const groupId = "group-p105-vent-dead-leg";
  const ids = Object.values(model.elements)
    .filter((el) => (el.kind === "run_segment" || el.kind === "run_fitting") && /^p105-/.test(el.id))
    .map((el) => el.id);
  return [
    { type: "create_group", groupId, name: "P-105 Vent Dead Leg", description: "A VTR riser whose capped dead leg was trimmed back to its header tee; shown only on P-105.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId },
    {
      type: "create_view",
      viewId: VENT_DEAD_LEG_PLAN,
      name: "Vent riser, header and drain",
      viewType: "floor_plan",
      crop: { min: pt(X0 - 3 * FT, Y0 - 5 * FT), max: pt(X0 + 9 * FT, Y0 + 5 * FT) },
      props: { level: "Level 2", discipline: "plumbing", scale: 24, viewBottomMm: Math.round(-2 * FT), viewDepthMm: Math.round(1 * FT), showLineCodes: false, groupDisplay: { [groupId]: "show" } },
    },
    // Looking north at the riser: the elbow that replaced the tee, with no leg below it, reads in elevation.
    {
      type: "create_view",
      viewId: VENT_DEAD_LEG_ELEVATION,
      name: "Vent riser, looking north",
      viewType: "elevation",
      crop: { min: pt(1 * FT, 12 * FT + DRAIN_MM - 1 * FT), max: pt(13 * FT, 12 * FT + VENT_DEAD_LEG_TOP_MM + 1 * FT) },
      props: {
        scale: 24,
        discipline: "plumbing",
        groupDisplay: { [groupId]: "show" },
        section: { start: pt(X0 - 4 * FT, Y0 - 4 * FT), end: pt(X0 + 10 * FT, Y0 - 4 * FT), depthMm: Math.round(8 * FT), direction: 1 },
      },
    },
    // Size (and the drain's slope) read from the pipes.
    ...[
      { id: "header", element: `${VENT_DEAD_LEG_TRIMMED}-header-s3`, at: pt(X0 + 3 * FT, Y0 + 2.5 * FT), t: 0.5, fields: ["pipe.size"] },
      { id: "drain", element: `${VENT_DEAD_LEG_TRIMMED}-drain-s1`, at: pt(X0 + 8 * FT, Y0 - 3.5 * FT), t: 0.25, fields: ["pipe.size", "pipe.slope"] },
    ].map(({ id, element, at, t, fields }): Command => ({
      type: "add_drawing_item", itemId: `tag-p105-${id}`, ownerId: VENT_DEAD_LEG_PLAN, shape: "tag", points: [at],
      tag: { elementId: element, template: "fields", fields, leader: true, anchorT: t, mask: true },
    })),
    { type: "create_sheet", sheetId: VENT_DEAD_LEG_SHEET, number: "P-105", name: "VENT DEAD LEG TRIMMED BACK TO ITS TEE", discipline: "plumbing", group: "Plumbing", sortOrder: 606 },
    { type: "place_viewport", viewportId: "vp-p105-vent-dead-leg-elev", sheetId: VENT_DEAD_LEG_SHEET, viewId: VENT_DEAD_LEG_ELEVATION, center: { x: 330, y: 250 }, scale: 24 },
    { type: "place_viewport", viewportId: "vp-p105-vent-dead-leg", sheetId: VENT_DEAD_LEG_SHEET, viewId: VENT_DEAD_LEG_PLAN, center: { x: 330, y: 450 }, scale: 24 },
    {
      type: "create_text_note",
      itemId: "note-p105-vent-dead-leg",
      ownerId: VENT_DEAD_LEG_SHEET,
      at: { x: 45, y: 55 },
      width: 520,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: VENT DEAD LEG TRIMMED BACK TO ITS TEE (ELEVATION AND PLAN BELOW)", bold: true }] },
        { runs: [{ text: "A 3\" PVC vent-through-roof riser on Level 2. Its header tee is 5 ft up; the header runs 6 ft east and drops to the 3\" drain it vents. As drawn, the riser ran on below the tee as a capped dead leg down to 2 ft with nothing under it, where water would stand; a vent has to drain back by gravity (IPC 905.2)." }] },
        { runs: [{ text: "It was trimmed back to its tee in one edit along the riser's own axis (routes.trimExtend, mode \"axis\", toFitting). The leg and its cap are gone, the tee is now a 90° elbow into the header, and the venting check finds nothing." }] },
        { runs: [{ text: "The vent-dead-leg-trim script draws the leg as found and trims it in a demo copy, then raises the terminal 12\" above the roof. Where no elbow fits (a smaller header), the tee stays and the riser is plugged just under it. A trim that would cut through another takeoff, pass the riser's other end, or move an end joined to an elbow is refused and says why." }] },
      ],
    },
  ];
}
