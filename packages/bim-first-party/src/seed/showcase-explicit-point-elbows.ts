// SPDX-License-Identifier: Apache-2.0
import { type Command, type ModelState } from "@permitzip/bim-kernel";

const FT = 304.8;
const X0 = 990_000;
const Y0 = 760_000;
const pt = (xFt: number, yFt = 0) => ({ x: X0 + xFt * FT, y: Y0 + yFt * FT });
/** Points `legFt` apart along plan headings in degrees from east. */
function along(headings: readonly number[], yFt: number, legFt = 8) {
  const pts = [pt(0, yFt)];
  for (const h of headings) {
    const last = pts[pts.length - 1] ?? pt(0, yFt);
    pts.push({ x: last.x + legFt * FT * Math.cos((h * Math.PI) / 180), y: last.y + legFt * FT * Math.sin((h * Math.PI) / 180) });
  }
  return pts;
}
const SHEET = "sheet-p176";
const GROUP = "group-p176-explicit-point-elbows";
const RUNS = [
  { id: "a", kind: "domestic_cold_water", material: "copper", headings: [0, 22.5], y: 0 },
  { id: "b", kind: "sanitary", material: "cast_iron", headings: [0, 45, 105], y: 14 },
  { id: "c", kind: "domestic_hot_water", material: "copper", headings: [10, 100, 145], y: 30, planHeadings: "any" as const },
] as const;
const system = (id: string) => `sys-p176-${id}`;
/** P-176's own pipes, kept off the P-001 legend. */
export const EXPLICIT_ELBOW_SYSTEMS: readonly string[] = RUNS.map((r) => system(r.id));

/** P-176 (#582): three pipes through the caller's own points, each turn made by an elbow of that angle. */
export function showcaseExplicitElbowRuns(): readonly Command[] {
  return RUNS.map((r): Command => ({
    type: "route_run", idPrefix: `p176-${r.id}`, levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 101.6, material: r.material },
    system: { id: system(r.id), kind: r.kind, name: `P-176 ${r.id.toUpperCase()} demo`, ...("planHeadings" in r ? { planHeadings: r.planHeadings } : {}) },
    elevationMm: 300, points: along(r.headings, r.y),
  }));
}

export function showcaseExplicitElbowSheet(model: ModelState): readonly Command[] {
  const systems = new Set<string>(RUNS.map((r) => system(r.id)));
  const ids = Object.values(model.elements).filter((e) => (e.kind === "run_segment" || e.kind === "run_fitting") && systems.has(e.systemId)).map((e) => e.id);
  return [
    { type: "create_group", groupId: GROUP, name: "P-176 Elbows Through Given Points", description: "Shown only on P-176.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: GROUP },
    { type: "create_view", viewId: "view-p176-plan", name: "Pipe through given points · plan", viewType: "floor_plan", crop: { min: pt(-2, -3), max: pt(24, 54) }, props: { discipline: "plumbing", level: "Level 1", scale: 48, groupDisplay: { [GROUP]: "show" } } },
    { type: "create_sheet", sheetId: SHEET, number: "P-176", name: "ELBOWS THROUGH GIVEN POINTS", discipline: "plumbing", group: "Plumbing", sortOrder: 676 },
    { type: "place_viewport", viewportId: "vp-p176-plan", sheetId: SHEET, viewId: "view-p176-plan", center: { x: 360, y: 300 }, scale: 48 },
    {
      type: "create_text_note", itemId: "note-p176-elbows", ownerId: SHEET, at: { x: 45, y: 40 }, width: 600,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: PIPE THROUGH GIVEN POINTS, ELBOW BY ELBOW", bold: true }] },
        { runs: [{ text: "Bottom: copper, one 22½° elbow. Middle: cast iron, a 45° then a 60° elbow. Top: copper turned 10° off the plan grid, 90° and 45° elbows, its system set to any plan heading." }] },
        { runs: [{ text: "Every point is where the caller put it. A turn no elbow makes is refused with its point and angle. No elbow here is adjustable." }] },
      ],
    },
  ];
}
