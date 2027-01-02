// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { assignedRoute, buildSheetSceneFor, measureElement, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { FEEDER_CONDUIT_LENGTH as E172 } from "../src/seed/showcase-feeder-conduit-length";

const model = createShowcaseDemoModel();
const link = (id: string) => {
  const el = model.elements[id];
  if (el?.kind !== "service_link") throw new Error(`Missing feeder ${id}`);
  return el;
};

it("E-172 measures H2's feeder along its whole conduit and keeps H3's estimate, saying why", () => {
  const route = assignedRoute(model.elements, link(E172.toH2));
  if (route.status !== "complete") throw new Error(`H2's route isn't complete: ${JSON.stringify(route)}`);
  const h2 = measureElement(model.elements, link(E172.toH2));
  expect(h2?.values["qto.length"]).toBeCloseTo(route.lengthMm / 1000, 6);
  // 20 m out, 10 m across and back, less the bends' cut-backs plus their arcs, then down into H2's top.
  expect(route.lengthMm).toBeGreaterThan(49_000);
  expect(h2?.values["qto.conductor_length"]).toBeCloseTo((4 * route.lengthMm) / 1000, 6);
  expect(h2?.assumed).toBeUndefined();

  expect(assignedRoute(model.elements, link(E172.toH3), { runs: "assigned conduit" })).toEqual({ status: "incomplete", reason: "The assigned conduit doesn't reach H3-E172." });
  const h3 = measureElement(model.elements, link(E172.toH3));
  expect(h3?.assumed?.["qto.length"]).toBe("Estimated as the right-angle distance from MSB-E172 to H3-E172. The assigned conduit doesn't reach H3-E172.");

  const view = model.elements[E172.scheduleViewId];
  if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing the E-172 schedule");
  const rows = openScheduleWithFallback(model, view.props.scheduleV2, { viewId: view.id, revision: model.revision }).rows();
  expect((rows.rowElementIds ?? rows.elementIds).flat().sort()).toEqual([E172.toH2, E172.toH3]);

  const svg = sceneToSvg(buildSheetSceneFor(model, E172.sheetId, { projectName: "Showcase" }));
  if (process.env.WRITE_SHEET) require("node:fs").writeFileSync(process.env.WRITE_SHEET, svg);
  expect(svg).toMatch(/Estimated as the right-angle distance from MSB-E172/i);
  expect(svg).toMatch(/RUN LENGTH/);
  for (const units of ["imperial", "metric"] as const) expect(sheetProof(showcaseInUnits(model, units), E172.sheetId).findings.filter((f) => f.kind !== "unit_leak" || f.source !== "nominal")).toEqual([]);
});

it("E-172 keeps its sample gear, conduit and feeders out of the campus quantities", () => {
  for (const id of [E172.swbd, E172.h2, E172.h3, E172.toH2, E172.toH3, "e172-emt-h2-s1", "e172-emt-h3-s1"]) {
    expect(model.elements[id]).toMatchObject({ groupId: E172.groupId });
  }
  for (const viewId of ["view-sched-campus-takeoff", "view-quantity-handoff"]) {
    const view = model.elements[viewId];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error(`Missing schedule ${viewId}`);
    const rows = openScheduleWithFallback(model, view.props.scheduleV2, { viewId, revision: model.revision }).rows();
    expect((rows.rowElementIds ?? rows.elementIds).flat().filter((id) => id.startsWith("e172-"))).toEqual([]);
  }
});
