// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { egressRoutes, parseEgressRoutes } from "@permitzip/bim-pack-architecture";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { EGRESS_ROUTE_OPTIONS, EGRESS_ROUTE_SHOWCASE_SHEET as SHEET } from "../src/seed/showcase-egress-routes";

describe("Showcase A-1150 egress routes", () => {
  const model = createShowcaseDemoModel();

  it("walks the main building's named routes, and finds the sofa in one", () => {
    const routes = parseEgressRoutes(EGRESS_ROUTE_OPTIONS.routes);
    if ("refused" in routes) throw new Error(routes.refused);
    const read = egressRoutes(model, { ...EGRESS_ROUTE_OPTIONS, routes, setAside: EGRESS_ROUTE_OPTIONS.setAside.split(", ") });
    if ("refused" in read) throw new Error(read.refused);
    expect(read.routes.map((r) => [r.name, r.status])).toEqual([["Conference", "obstructed"], ["Studio front", "continuous"], ["Studio side", "continuous"]]);
    expect(read.routes[0]?.legs[0]?.blockedBy).toEqual(["sofa-mezzanine-l2"]);
    expect(read.shared).toMatchObject([{ routes: ["Studio front", "Studio side"], until: "D104" }]);
    expect(read.unreadIds).toEqual([]);
  });

  it.each(["imperial", "metric"] as const)("prints in %s with nothing overlapping", (units) => {
    const switched = showcaseInUnits(model, units);
    expect(sceneToSvg(buildSheetSceneFor(switched, SHEET, { projectName: "Showcase" }))).toContain("STRETCH BY STRETCH");
    expect(sheetProof(switched, SHEET).findings).toEqual([]);
  });
});
