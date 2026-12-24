// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

export const LIVE_CHARTS_SHEET = "sheet-g032-charts";
export const LIVE_CHARTS = { area: "view-g032-area", people: "view-g032-people", profile: "view-g032-profile" } as const;
/** Hour of day, sensible and latent cooling, MBH. Made up. */
const PROFILE = [[0, 30, 8], [3, 28, 8], [6, 34, 10], [9, 72, 24], [12, 110, 36], [15, 138, 40], [18, 96, 30], [21, 48, 14], [24, 30, 8]];

/**
 * G-032: charts as views. Two read the campus room schedule, so they follow the
 * rooms; the third is typed and says so. Run after the Room Schedule exists.
 */
export function showcaseLiveCharts(): readonly Command[] {
  const rooms = { id: "rooms", source: "schedule", params: { viewId: "view-sched-rooms" } };
  const size = { x: 240, y: 150 };
  return [
    { type: "create_sheet", sheetId: LIVE_CHARTS_SHEET, number: "G-032", name: "LIVE CHARTS", discipline: "general", group: "Coordination", sortOrder: 816 },
    {
      type: "create_view", viewId: LIVE_CHARTS.area, name: "Room area by level", viewType: "chart",
      props: { chart: { v: 1, space: "xy", size, sources: [rooms], axes: { x: { label: "Level" }, y: { label: "Area" } }, layers: [{ id: "area", source: "rooms", mark: "bar", fields: { x: "level", y: "area" }, aggregate: "sum" }] } },
    },
    {
      type: "create_view", viewId: LIVE_CHARTS.people, name: "People by room use", viewType: "chart",
      props: { chart: { v: 1, space: "xy", size, sources: [rooms], axes: { x: { label: "People" }, y: { label: "Use" } }, layers: [{ id: "people", source: "rooms", mark: "bar", fields: { y: "space_use", x: "occupants" }, aggregate: "sum" }] } },
    },
    {
      type: "create_view", viewId: LIVE_CHARTS.profile, name: "Cooling load, design day", viewType: "chart",
      props: { chart: {
        v: 1, space: "xy", size,
        sources: [{ id: "typed", source: "table", params: { columns: [{ id: "hour", label: "Hour", unit: "h" }, { id: "sensible", label: "Sensible", unit: "MBH" }, { id: "latent", label: "Latent", unit: "MBH" }], rows: PROFILE } }],
        axes: { x: { label: "Hour of day", scale: "time" }, y: { label: "Cooling load", unit: "MBH", min: 0 } },
        layers: [
          { id: "sensible", source: "typed", mark: "line", fields: { x: "hour", y: "sensible" } },
          { id: "latent", source: "typed", mark: "line", fields: { x: "hour", y: "latent" } },
        ],
        references: [{ id: "capacity", axis: "y", at: { value: 150, unit: "MBH" }, label: "UNIT CAPACITY 150 MBH" }],
      } },
    },
    { type: "place_viewport", viewportId: "vp-g032-area", sheetId: LIVE_CHARTS_SHEET, viewId: LIVE_CHARTS.area, center: { x: 165, y: 130 } },
    { type: "place_viewport", viewportId: "vp-g032-people", sheetId: LIVE_CHARTS_SHEET, viewId: LIVE_CHARTS.people, center: { x: 440, y: 130 } },
    { type: "place_viewport", viewportId: "vp-g032-profile", sheetId: LIVE_CHARTS_SHEET, viewId: LIVE_CHARTS.profile, center: { x: 165, y: 310 } },
    {
      type: "create_text_note", itemId: "note-g032-charts", ownerId: LIVE_CHARTS_SHEET, at: { x: 330, y: 240 }, width: 220,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: CHARTS THAT FOLLOW THE MODEL", bold: true }] },
        { runs: [{ text: "Room area and people read the Room Schedule. Change a room and both redraw, on screen and in the PDF." }] },
        { runs: [{ text: "The cooling profile was typed into the chart, so it prints TYPED VALUES. Its numbers are made up." }] },
        { runs: [{ text: "Scripts make the same charts with charts.create; see the live-charts example." }] },
      ],
    },
  ];
}
