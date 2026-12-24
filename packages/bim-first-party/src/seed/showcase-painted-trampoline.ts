// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { SHOWCASE_PAINTED_TRAMPOLINE } from "./showcase-painted-trampoline.recorded";

const sheetId = "sheet-g445-painted-parts";
const viewId = "view-g445-painted-parts-3d";
const closeId = "view-g445-painted-parts-close";
const planId = "view-g445-painted-parts-plan";
const groupId = "group-g445-painted-parts";
const typeId = "showcase-painted-trampoline";
const origin = { x: 60_000, y: 480_000 };
const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });

/** G-445: a part with everything on it painted, once ready to use and once with its pad up, away from the building and hidden everywhere but here. */
export function showcasePaintedPartsSheet(): readonly Command[] {
  const show = { discipline: "architecture", groupDisplay: { [groupId]: "show" } } as const;
  const floorId = "showcase-painted-floor";
  const placed = [{ id: "showcase-painted-1", mark: "TR-1", x: 0, values: { lift: 0 } }, { id: "showcase-painted-2", mark: "TR-2", x: 3900, values: { lift: 500 } }];
  return [
    { type: "create_group", groupId, name: "G-445 Painted parts", description: "Synthetic sample; show on its own views only.", defaultVisibility: "hide" },
    { type: "create_element", elementId: floorId, levelId: "L1", kind: "slab", placement: { kind: "area", outline: [at(-2300, -2300), at(6200, -2300), at(6200, 2300), at(-2300, 2300)] }, size: { thicknessMm: 150 } },
    { type: "save_part_types", label: "Painted trampoline (G-445 demo)", types: [{ typeId, definition: SHOWCASE_PAINTED_TRAMPOLINE }] },
    ...placed.map(({ id, mark, x, values }): Command => ({ type: "place_part", partId: id, typeId, levelId: "L1", position: at(x, 0), rotationDeg: -90, mark, values })),
    { type: "assign_elements_to_group", groupId, ids: [floorId, ...placed.map((p) => p.id)] },
    {
      type: "create_3d_view", viewId, name: "Painted trampolines", projection: "perspective", showCropBox: false,
      camera: { eye: { ...at(1950, -5600), z: 3300 }, target: { ...at(1950, 0), z: 650 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 52, orthoHeightMm: 5000 },
      cropBox: { center: { ...at(1950, 0), z: 800 }, halfSize: { x: 4300, y: 2400, z: 1000 }, rotationDeg: 0 },
    },
    { type: "set_view_properties", viewId, props: { ...show, visualStyle: "realistic", detailLevel: "fine" } },
    {
      type: "create_3d_view", viewId: closeId, name: "Springs, stitching and plate", projection: "perspective", showCropBox: false,
      camera: { eye: { ...at(3300, -2350), z: 1050 }, target: { ...at(3550, -1250), z: 700 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 48, orthoHeightMm: 1500 },
      cropBox: { center: { ...at(1950, 0), z: 800 }, halfSize: { x: 4300, y: 2400, z: 1000 }, rotationDeg: 0 },
    },
    { type: "set_view_properties", viewId: closeId, props: { ...show, visualStyle: "realistic", detailLevel: "fine" } },
    {
      type: "create_view", viewId: planId, name: "Painted trampolines, plan", viewType: "floor_plan",
      crop: { min: at(-2500, -2500), max: at(6400, 2500) }, props: { ...show, level: "Level 1", scale: 96 },
    },
    { type: "create_sheet", sheetId, number: "G-445", name: "PARTS WITH PAINTED FINISHES", discipline: "general", group: "Coordination", sortOrder: 8445, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g445-painted-parts", ownerId: sheetId, at: { x: 22, y: 20 }, width: 330, textSize: 3.2,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC SAMPLE", bold: true }] },
        { runs: [{ text: "The weave, stitching, badge, pad seams and rating plate are drawn by the painted-trampoline script example and saved in the part, so they go with it to any model. TR-2 is the same part with its pad lifted off the springs. In a 3D walk, step onto the mat to bounce, or face the pad and press E to lift it. Change a finish with parts.paint." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g445-3d", sheetId, viewId, center: { x: 118, y: 165 }, scale: 48 },
    { type: "place_viewport", viewportId: "vp-g445-close", sheetId, viewId: closeId, center: { x: 280, y: 185 }, scale: 20 },
    { type: "place_viewport", viewportId: "vp-g445-plan", sheetId, viewId: planId, center: { x: 280, y: 95 }, scale: 96 },
  ];
}
