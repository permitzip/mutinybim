// SPDX-License-Identifier: Apache-2.0
import { collectHeightChange, type Command, type ModelState, type RunSegment } from "@permitzip/bim-kernel";
import { showcaseLengthField as len, showcaseTable } from "./showcase-table";

/**
 * P-172 (#491): the top run of a branch raised on its own, off a 45° wye on a trunk that stays. Drawn twice: A as drawn, B raised 200 mm.
 * The wye slid along its trunk and its leg got shorter; nothing turned. Synthetic, shown only on P-172.
 */
export const WYE_HEIGHT = { sheetId: "sheet-p172", groupId: "group-p172", systemId: "sys-p172", drainSystemId: "sys-p172-drain", riseMm: 200 } as const;
export const WYE_HEIGHT_SYSTEMS = [WYE_HEIGHT.systemId, WYE_HEIGHT.drainSystemId] as const;
const { sheetId, groupId, systemId, riseMm } = WYE_HEIGHT;
const LOW = 2_500;
const AT = [["a", 0], ["b", 11_000]] as const;
const at = (x: number, y: number) => ({ x: 580_000 + x, y: 680_000 + y });

export const showcaseWyeHeightRuns = (): readonly Command[] => AT.flatMap(([key, dx]): Command[] => {
  const pipe = { type: "route_run" as const, levelId: "L1", domain: "pipe" as const, size: { shape: "pipe" as const, nominalMm: 101.6, material: "pvc" as const }, insulation: null, elevationMm: LOW, system: { id: systemId, kind: "vent" as const, name: "Vent (P-172 demo)" } };
  return [
    // Start each worked vent on its own drain so the horizontal demo has a real drain-back path.
    { ...pipe, idPrefix: `p172-${key}-drain`, system: { id: WYE_HEIGHT.drainSystemId, kind: "sanitary", name: "Drain (P-172 demo)" }, elevationMm: -500, flow: "against_points", points: [at(dx + 7_500, 0), { ...at(dx + 9_000, 0), elevationMm: 1_200 }] },
    { ...pipe, idPrefix: `p172-${key}-main`, to: { kind: "run_end", elementId: `p172-${key}-drain-s2`, port: "end" }, points: [at(dx, 0), at(dx + 9_000, 0)] },
    { ...pipe, idPrefix: `p172-${key}`, riseStyle: "45", from: { kind: "run_branch", segmentId: `p172-${key}-main-s1` }, points: [at(dx + 6_000, 0), { ...at(dx + 5_000, 1_000), elevationMm: LOW + 600 }, at(dx + 5_000, 5_000)] },
  ];
});

/** Branch B's top run raised the way `routes.changeHeight` raises it, with only that run named. */
export function showcaseWyeHeightRaise(model: ModelState): readonly Command[] {
  // Finish both ends of each worked example in open air after the height edit.
  // A horizontal vent ending below the level above would leave an actual open vent indoors.
  const roof = model.elements.ROOF;
  if (roof?.kind !== "level") throw new Error("Showcase P-172: missing roof level");
  const terminal = roof.elevationMm + 600;
  const upright = (idPrefix: string, elementId: string, port: "start" | "end"): Command => {
    const segment = model.elements[elementId];
    if (segment?.kind !== "run_segment") throw new Error(`Showcase P-172: missing ${elementId}`);
    const { x, y } = segment[port];
    return {
      type: "route_run", idPrefix, levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: "pvc" },
      system: { id: systemId, kind: "vent", name: "Vent (P-172 demo)" },
      from: { kind: "run_end", elementId, port }, turnAtStart: true, points: [{ x, y, elevationMm: terminal }],
    };
  };
  return [
    { type: "move_elements", ids: [...collectHeightChange(model.elements, ["p172-b-s3"]).elementIds], delta: { x: 0, y: 0 }, dzMm: riseMm },
    ...AT.flatMap(([key]) => [
      upright(`p172-${key}-up-main`, `p172-${key}-main-s1`, "start"),
      upright(`p172-${key}-up-branch`, `p172-${key}-s3`, "end"),
    ]),
  ];
}

/** Each branch as it is stored: how far along its trunk the wye is, how long the leg out of it is, and how high the top run is. */
export function showcaseWyeHeightRows(model: ModelState): { readonly wye: number; readonly leg: number; readonly top: number }[] {
  const run = (id: string): RunSegment => {
    const el = model.elements[id];
    if (el?.kind !== "run_segment") throw new Error(`Showcase P-172: ${id} isn't a run`);
    return el;
  };
  return AT.map(([key]) => {
    const leg = run(`p172-${key}-s1`);
    const wye = model.elements[leg.links.start?.elementId ?? ""];
    if (wye?.kind !== "run_fitting" || !wye.host) throw new Error(`Showcase P-172: branch ${key} isn't on its trunk`);
    return { wye: Math.round(wye.host.s), leg: Math.round(Math.hypot(leg.end.x - leg.start.x, leg.end.y - leg.start.y)), top: Math.round(run(`p172-${key}-s3`).start.z) };
  });
}

export function showcaseWyeHeightSheet(model: ModelState): readonly Command[] {
  const show = { groupDisplay: { [groupId]: "show" as const }, discipline: "plumbing" };
  const [a, b] = showcaseWyeHeightRows(model);
  if (!a || !b) throw new Error("Showcase P-172 has two branches");
  return [
    { type: "create_group", groupId, name: "P-172 Height off a wye", description: "Two trunks with a branch each; shown only on P-172.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: Object.keys(model.elements).filter((id) => id.startsWith("p172-")), groupId },
    { type: "create_sheet", sheetId, number: "P-172", name: "RAISE A RUN OFF A 45° WYE", discipline: "plumbing", group: "Plumbing", sortOrder: 672, titleBlock: "ansi_b_mutinybim" },
    { type: "create_view", viewId: "view-p172-plan", name: "Plan: A as drawn, B raised", viewType: "floor_plan", crop: { min: at(-600, -700), max: at(20_600, 5_300) }, props: { level: "Level 1", scale: 96, ...show } },
    ...AT.map(([key, dx]): Command => ({
      type: "create_view", viewId: `view-p172-${key}`, name: key === "a" ? "Branch A, as drawn" : "Branch B, top run raised", viewType: "elevation", crop: { min: { x: 0, y: LOW - 500 }, max: { x: 6_000, y: LOW + 1_300 } },
      props: { scale: 48, hiddenElementIds: ["L1", "L2"], ...show, section: { start: at(dx + 6_600, -600), end: at(dx + 6_600, 5_400), depthMm: 2_200, direction: 1, showInDisciplines: [] } },
    })),
    { type: "place_viewport", viewportId: "vp-p172-plan", sheetId, viewId: "view-p172-plan", center: { x: 140, y: 70 }, scale: 96 },
    ...AT.map(([key], i): Command => ({ type: "place_viewport", viewportId: `vp-p172-${key}`, sheetId, viewId: `view-p172-${key}`, center: { x: 95 + i * 145, y: 150 }, scale: 48 })),
    showcaseTable(sheetId, "note-p172-read", 2.4, 30, 190, 130, "AT SETUP", [
      "Reading | A | B",
      `Wye, along its trunk | ${len(a.wye)} | ${len(b.wye)}`,
      `Leg out of the wye | ${len(a.leg)} | ${len(b.leg)}`,
      `Top run's height | ${len(a.top)} | ${len(b.top)}`,
      `Rise from A | ${len(0)} | ${len(b.top - a.top)}`,
    ]),
    {
      type: "create_text_note", itemId: "note-p172-words", ownerId: sheetId, at: { x: 180, y: 190 }, width: 150, textSize: 2.4,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: RAISE ONE RUN OF A BRANCH", bold: true }] },
        { runs: [{ text: "Only B's top run was selected and raised. Its trunk stayed. The wye slid along the trunk and its leg got shorter, so every piece still runs the way it did." }] },
        { runs: [{ text: "Script: routes.changeHeight(ctx, { ids: [topRun], by }). Synthetic." }] },
      ],
    },
  ];
}
