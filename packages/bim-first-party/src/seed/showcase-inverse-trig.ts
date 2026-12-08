// SPDX-License-Identifier: Apache-2.0
import { partDefinition, type Command, type PartTypeDefinition } from "@permitzip/bim-kernel";

const pt = (x: number, y: number) => ({ x, y });

/** A plan marker whose bearing, arrow geometry and tag all read the same stored atan2 formula. */
export const SHOWCASE_INVERSE_TRIG_MARKER: PartTypeDefinition = partDefinition("Inverse trig angle marker", {
  typeName: "Formula bearing",
  typeMark: "ATAN2",
  category: "generic",
  description: "An annotative direction marker whose line and tag resolve from atan2(y, x).",
  typeParams: [],
  typeValues: {},
  instanceParams: [
    { name: "atan2_y", label: "atan2 y", kind: "number", min: -1, max: 1, required: true },
    { name: "atan2_x", label: "atan2 x", kind: "number", min: -1, max: 1, required: true },
    { name: "atan2_angle", label: "atan2 bearing", kind: "angle", formula: "atan2(atan2_y, atan2_x)" },
  ],
  connectors: [],
  geometry: [{ kind: "cylinder", center: [0, 0, 0], radius: 2, height: 2, axis: "z" }],
  symbol: [
    { kind: "line", from: [0, 0], to: [70, 0], units: "paper", pen: "thin" },
    {
      kind: "line",
      from: [0, 0],
      to: [
        { formula: "70 * cos(atan2_angle)" },
        { formula: "70 * sin(atan2_angle)" },
      ],
      units: "paper",
      pen: "heavy",
    },
    { kind: "circle", center: [0, 0], radius: 1.8, units: "paper", pen: "medium" },
  ],
  tagFields: ["mark", "atan2_angle"],
  source: { kind: "builtin", libraryVersion: "inverse-trig-angle-marker-1" },
});

/** One review sheet: two instances of the same formula-backed marker type, from a common +x baseline. */
export function showcaseInverseTrigAngleSheet(): readonly Command[] {
  const sheetId = "sheet-g439-inverse-trig";
  const viewId = "view-g439-inverse-trig";
  const tagStyleId = "tag-style-g439-inverse-trig";
  const groupId = "group-g439-inverse-trig-proof";
  const typeId = "inverse-trig-angle-marker";
  const markerA = "inverse-trig-atan2-q1";
  const markerB = "inverse-trig-atan2-q2";
  // Keep the proof pair well outside the Showcase campus extents, in a clean proof-only crop.
  const markerAX = 250_000;
  const markerBX = 258_000;
  const markerY = 250_000;
  return [
    { type: "save_part_types", label: "Showcase inverse-trig angle marker", types: [{ typeId, definition: SHOWCASE_INVERSE_TRIG_MARKER }] },
    { type: "create_group", groupId, name: "G-439 Inverse Trig Proof", description: "Formula markers shown only on the G-439 proof sheet.", defaultVisibility: "hide" },
    {
      type: "place_part",
      partId: markerA,
      typeId,
      levelId: "L1",
      position: pt(markerAX, markerY),
      mark: "",
      values: { atan2_y: 1, atan2_x: 1 },
    },
    {
      type: "place_part",
      partId: markerB,
      typeId,
      levelId: "L1",
      position: pt(markerBX, markerY),
      mark: "",
      values: { atan2_y: 1, atan2_x: -1 },
    },
    { type: "assign_elements_to_group", ids: [markerA, markerB], groupId },
    {
      type: "create_tag_style",
      styleId: tagStyleId,
      name: "Inverse trig bearing",
      lines: ["atan2({param.atan2_y}, {param.atan2_x}) = {param.atan2_angle}°"],
      textSizeMm: 3.2,
      leader: false,
      box: "none",
      appliesTo: [],
    },
    {
      type: "create_view",
      viewId,
      name: "atan2(1, 1) and atan2(1, −1)",
      viewType: "floor_plan",
      crop: { min: pt(248_000, 247_000), max: pt(260_000, 255_000) },
      props: {
        level: "Level 1",
        discipline: "architecture",
        scale: 45,
        groupDisplay: { [groupId]: "show" },
      },
    },
    {
      type: "add_drawing_item",
      itemId: "g439-atan2-q1-tag",
      ownerId: viewId,
      shape: "tag",
      points: [pt(markerAX - 500, markerY - 900)],
      tag: { elementId: markerA, template: "fields", fields: ["atan2_angle"], styleId: tagStyleId, leader: false },
    },
    {
      type: "add_drawing_item",
      itemId: "g439-atan2-q2-tag",
      ownerId: viewId,
      shape: "tag",
      points: [pt(markerBX - 500, markerY - 900)],
      tag: { elementId: markerB, template: "fields", fields: ["atan2_angle"], styleId: tagStyleId, leader: false },
    },
    {
      type: "create_sheet",
      sheetId,
      number: "G-439",
      name: "INVERSE TRIG PART FORMULAS",
      discipline: "general",
      group: "Coordination",
      sortOrder: 8439,
      titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note",
      itemId: "note-g439-inverse-trig",
      ownerId: sheetId,
      at: { x: 22, y: 17 },
      width: 310,
      textSize: 3.4,
      paragraphs: [
        { runs: [{ text: "INVERSE TRIG PART FORMULAS", bold: true }] },
        { runs: [{ text: "Common +x baseline; each glyph and angle label resolves from its placed part’s atan2(y, x) formula." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g439-inverse-trig", sheetId, viewId, center: { x: 178, y: 142 }, scale: 45, title: "none" },
  ];
}
