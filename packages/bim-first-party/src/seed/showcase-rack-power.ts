// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

type Route = Extract<Command, { type: "route_run" }>;
type Edit = Extract<Command, { type: "batch_edits" }>["commands"][number];
type Path = "a" | "b";
const ft = (n: number) => Math.round(304.8 * n);
const point = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

// Three poles in one breaker column. Positions 1–72 are hall taps,
// 73–84 serve the meet-me room, 85–108 are available for reserve taps.
function positions(index: number) {
  const start = Math.floor(index / 2) * 6 + index % 2 + 1;
  return [start, start + 2, start + 4];
}

function busway(path: Path, prefix: string, points: Route["points"]): Route {
  return {
    type: "route_run", idPrefix: prefix, domain: "profile", levelId: "L1",
    system: { id: path === "a" ? "show-hall-busway" : "show-hall-busway-b", kind: "electrical.busway_path",
      name: "2N Busway " + path.toUpperCase() + " — UPS distribution" },
    size: { shape: "rect", width: 200, height: 120 },
    elevationMm: path === "a" ? 3150 : 3285,
    points,
  };
}

/** Each path starts over its UPS output. Continuous runs cross all four
 * rows. Segment assignments stop at the rack's own row. The project does
 * not specify individual tap-off boxes or the manufacturer's final whips. */
export function rackPower(): Command[] {
  const routes: Route[] = [];
  const links: Edit[] = [];
  for (const [path, hall, prefix, sourceX, startX, endX, returnX] of [
    ["a", 1, "busway", 120, 117, 151, 117],
    ["a", 2, "busway-a-dh2", 130, 161, 210, 177],
    ["b", 1, "busway-b-dh1", 192, 174, 115, 151],
    ["b", 2, "busway-b-main", 202, 210, 177, 210],
  ] as const) {
    const sourceId = "dc-ups-" + path + hall;
    const route = busway(path, "show-hall-" + prefix, [point(sourceX, 60), point(startX, 60)]);
    const tie = "show-hall-busway-feeder-" + path + hall;
    const swbd = path === "a" ? 124 : 198;
    const offset = path === "a" ? -300 : 300;
    const entry = ft(sourceX) + offset;
    const y = ft(hall === 1 ? 66 : 68);
    routes.push(busway(path, tie, [point(swbd, 71), { x: ft(swbd), y }, { x: entry, y }, { x: entry, y: ft(60) }]));
    const feeder = "fdr-dc-" + path + hall;
    links.push(
      { type: "create_service_link", linkId: feeder, sourceId: "dc-swbd-" + path, members: [{ elementId: sourceId, connector: "feeder" }],
        positions: positions(hall - 1), electrical: { ratingA: 1600 }, description: "UPS-" + path.toUpperCase() + hall + " input" },
      { type: "edit_service_link", linkId: feeder, realizedBy: [tie + "-s1", tie + "-s2", tie + "-s3"] },
    );
    const tap = (elementId: string, slot: number) => {
      const linkId = "ckt-" + elementId + "-power-" + path;
      const realizedBy = route.points.slice(1).map((_, i) => route.idPrefix + "-s" + (i + 1));
      links.push(
        { type: "create_service_link", linkId, sourceId, positions: positions(slot), electrical: { ratingA: 35 },
          description: elementId + " · PDU " + path.toUpperCase(), members: [{ elementId, connector: "power_" + path }] },
        { type: "edit_service_link", linkId, realizedBy },
      );
    };
    let x: number = startX;
    for (let i = 0; i < 4; i++) {
      const yRow = (path === "a" ? 43 : 39) - i * 12;
      route.points.push(point(x, yRow));
      x = i % 2 ? returnX : endX;
      route.points.push(point(x, yRow));
      const row = String.fromCharCode((hall === 1 ? 68 : 72) - i);
      for (let c = 1; c <= 6; c++) tap("dc-rack-dh" + hall + "-" + row + c, (3 - i) * 6 + c - 1);
      if (i === 0 && ((path === "a" && hall === 2) || (path === "b" && hall === 1))) {
        for (let c = 1; c <= 4; c++) tap("dc-mmr-rack-" + c, 23 + c);
      }
    }
    routes.push(route);
  }
  return [...routes, { type: "batch_edits", label: "Connect rack PDUs to A/B busways", commands: links }];
}
