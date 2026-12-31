// SPDX-License-Identifier: Apache-2.0
import { hostVoidsOf, measureElement, openingSillMm, type Command, type ModelState } from "@permitzip/bim-kernel";
import { showcaseTable } from "./showcase-table";

/**
 * A-1196 (#492): a new opening that runs into one already there, after the wall was raised. Two like walls start at
 * 2.8 m with an opening near the head, a sleeve and a door. B is raised to 3.6 m, and a second opening that begins inside
 * the first shares its cut. The table reads both walls back. Synthetic, shown only on A-1196.
 */
export const COMBINED_OPENINGS = { sheetId: "sheet-a1196", groupId: "group-a1196", first: "a1196-a", raised: "a1196-b", lowMm: 2_800, highMm: 3_600, longMm: 5_000 } as const;
const { sheetId, groupId, first, raised, lowMm, highMm, longMm } = COMBINED_OPENINGS;
const at = (x: number, y: number) => ({ x: 580_000 + x, y: 700_000 + y });
const Y = { [first]: 0, [raised]: 4_000 } as const;
type WallId = keyof typeof Y;
const louver = (id: WallId) => `${id}-louver`, duct = `${raised}-duct`;
const pieces = (id: WallId) => [id, `${id}-door`, louver(id), `${id}-sleeve`];
const hole = (elementId: string, hostId: string, mark: string, s: number, widthMm: number, heightMm: number, sill: number, values: Record<string, string> = {}, openingType: "opening" | "door" = "opening"): Command => ({
  type: "create_hosted", elementId, kind: "opening", openingType, hostId, mark, s, side: 1, size: { widthMm, heightMm }, values: { "opening.sill_mm": sill, ...values },
});

export const showcaseCombinedOpenings = (): readonly Command[] => ([first, raised] as const).flatMap((id): readonly Command[] => [
  { type: "create_element", elementId: id, kind: "wall", levelId: "L1", placement: { kind: "line", start: at(0, Y[id]), end: at(longMm, Y[id]) }, size: { thicknessMm: 200, heightMm: lowMm } },
  hole(`${id}-door`, id, "D-1", 900, 900, 2_100, 0, {}, "door"),
  hole(louver(id), id, id === first ? "LV-A" : "LV-B", 2_600, 800, 400, 2_300),
  hole(`${id}-sleeve`, id, id === first ? "SL-A" : "SL-B", 4_200, 200, 200, 2_400, { "opening.shape": "round" }),
]);

/** Raise B, then run the new opening into LV-B. Its own name and LV-B's say that they may. */
export function showcaseCombinedOpeningsRaise(model: ModelState): readonly Command[] {
  const wall = model.elements[raised];
  if (wall?.kind !== "wall" || wall.placement?.kind !== "line") throw new Error("Showcase A-1196 needs its second wall");
  return [
    { type: "set_element_placement", elementId: raised, placement: wall.placement, heightMm: highMm },
    { type: "set_element_values", elementIds: [louver(raised)], values: { "opening.combine": "louver" } },
    hole(duct, raised, "LV-C", 2_900, 500, 700, 2_550, { "opening.combine": "louver" }),
  ];
}

/** Each wall's plain openings (mark, width, sill and height, mm), and the area of wall it is short of, m². */
export function showcaseCombinedOpeningsRows(model: ModelState): { readonly heightMm: number; readonly openings: readonly string[]; readonly cut: number }[] {
  return ([first, raised] as const).map((id) => {
    const wall = model.elements[id];
    const net = wall && measureElement(model.elements, wall)?.values["qto.area_net"];
    if (wall?.kind !== "wall" || net === undefined) throw new Error(`Showcase A-1196: ${id} can't be measured`);
    const openings = hostVoidsOf(model.elements, id).flatMap((v) => {
      const o = model.elements[v.elementId];
      return o?.kind === "opening" && o.openingType === "opening" && o.values?.["opening.shape"] !== "round" ? [`${o.mark} ${o.width} x ${o.height} at ${openingSillMm(o, model.elements)}`] : [];
    }).sort();
    return { heightMm: wall.height, openings, cut: Math.round((longMm * wall.height / 1e6 - net) * 1000) / 1000 };
  });
}

export function showcaseCombinedOpeningsSheet(model: ModelState): readonly Command[] {
  const [a, b] = showcaseCombinedOpeningsRows(model);
  if (!a || !b) throw new Error("Showcase A-1196 needs both walls");
  const elevation = (id: WallId, name: string, y: number): readonly Command[] => [
    {
      type: "create_view", viewId: `view-${id}`, name, viewType: "elevation", crop: { min: { x: 0, y: -300 }, max: { x: 6_000, y: 3_900 } },
      props: { level: "Level 1", scale: 48, discipline: "architecture", groupDisplay: { [groupId]: "show" }, section: { start: at(-500, Y[id] - 800), end: at(5_500, Y[id] - 800), depthMm: 1_200, direction: 1, showInDisciplines: [] } },
    },
    { type: "place_viewport", viewportId: `vp-${id}`, sheetId, viewId: `view-${id}`, center: { x: id === first ? 90 : 235, y }, scale: 48 },
  ];
  return [
    { type: "create_group", groupId, name: "A-1196 Combined openings", description: "Synthetic walls shown only on A-1196.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: [...pieces(first), ...pieces(raised), duct], groupId },
    { type: "create_sheet", sheetId, number: "A-1196", name: "COMBINE OPENINGS IN A RAISED WALL", discipline: "architecture", group: "Architectural", sortOrder: 1196, titleBlock: "ansi_b_mutinybim" },
    ...elevation(first, "A, as first drawn", 95),
    ...elevation(raised, "B, after raising the wall", 95),
    showcaseTable(sheetId, "note-a1196-read", 2.4, 30, 165, 170, "READ BACK FROM THE MODEL", [
      "Reading | A | B",
      `Wall height, mm | ${a.heightMm} | ${b.heightMm}`,
      ...[0, 1].map((i) => `${i ? "Second" : "First"} opening, mm | ${a.openings[i] ?? "none"} | ${b.openings[i] ?? "none"}`),
      `Cut from the wall, sq m | ${a.cut} | ${b.cut}`,
    ]),
    {
      type: "create_text_note", itemId: "note-a1196-how", ownerId: sheetId, at: { x: 215, y: 165 }, width: 90,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: COMBINE OPENINGS IN A RAISED WALL", bold: true }] },
        { runs: [{ text: "LV-C starts inside LV-B. Both keep their own record, and the part they share is cut once. The door and the sleeve didn't change." }] },
        { runs: [{ text: "Script: building.wallOpening(ctx, { ..., combineWith: louver }). What carries the wall over the wider hole isn't checked. Synthetic." }] },
      ],
    },
  ];
}
