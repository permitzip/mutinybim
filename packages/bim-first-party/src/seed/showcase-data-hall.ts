// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

type Route = Extract<Command, { type: "route_run" }>;

/** Separate ground-floor example, outside the building used by other Showcase views. */
export function showcaseDataHall(): readonly Command[] {
  const runs: ReadonlyArray<Pick<Route, "domain" | "size" | "system"> & { y: number; prefix: string }> = [
    { prefix: "tray", y: 1200, domain: "profile", size: { shape: "rect", width: 450, height: 100, openWallMm: 2 },
      system: { id: "show-hall-tray", kind: "electrical.data_tray", name: "Synthetic data tray" } },
    { prefix: "busway", y: 5500, domain: "profile", size: { shape: "rect", width: 200, height: 120 },
      system: { id: "show-hall-busway", kind: "electrical.busway_path", name: "Synthetic busway envelope" } },
    { prefix: "supply", y: 9800, domain: "pipe", size: { shape: "pipe", nominalMm: 50.8, material: "steel", spec: "sch40" },
      system: { id: "show-hall-supply", kind: "chilled_water_supply", name: "Synthetic cooling supply" } },
    { prefix: "return", y: 14100, domain: "pipe", size: { shape: "pipe", nominalMm: 50.8, material: "steel", spec: "sch40" },
      system: { id: "show-hall-return", kind: "chilled_water_return", name: "Synthetic cooling return" } },
  ];
  return [
    ...runs.map(({ prefix, y, ...spec }): Route => ({
      type: "route_run", ...spec, idPrefix: `show-hall-${prefix}`, levelId: "L1", elevationMm: 2800,
      points: [{ x: 31000, y }, { x: 37000, y }, { x: 37000, y: y + 3200 }],
    })),
    ...(["electrical", "mechanical"] as const).map((discipline): Command => ({
      type: "create_view", viewId: `view-data-hall-${discipline}`,
      name: discipline === "electrical" ? "Data hall tray and busway" : "Data hall cooling supply and return",
      viewType: "floor_plan", crop: { min: { x: 29700, y: 0 }, max: { x: 39000, y: 18500 } },
      props: { level: "Level 1", scale: 48, cutHeightMm: 3500, discipline },
    })),
    { type: "create_sheet", sheetId: "sheet-m152", number: "M-152", name: "DATA HALL ROUTING — SYNTHETIC", discipline: "mechanical" },
    { type: "place_viewport", viewportId: "vp-data-hall-electrical", sheetId: "sheet-m152", viewId: "view-data-hall-electrical", center: { x: 280, y: 310 } },
    { type: "place_viewport", viewportId: "vp-data-hall-mechanical", sheetId: "sheet-m152", viewId: "view-data-hall-mechanical", center: { x: 610, y: 310 } },
    { type: "create_text_note", itemId: "note-data-hall-routes", ownerId: "sheet-m152", at: { x: 41, y: 58 }, width: 650,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC DATA HALL ROUTING", bold: true }] },
        { runs: [{ text: "Four real native paths: open cable tray, busway envelope, cooling supply and cooling return." }] },
        { runs: [{ text: "Each path has two intentionally open ends. Capacity, product takeoffs and fabrication are not assessed." }] },
      ],
    },
  ];
}
