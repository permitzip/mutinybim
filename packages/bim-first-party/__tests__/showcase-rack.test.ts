/** @jest-environment node */
import { executeCommand, localBounds, materialOf, partTypeDefinitionSchema, partTypeImportReport, partTypeIssues, resolveConnectors, resolveGeometry } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { DC_GENERATOR_2MW, DC_SERVER_RACK_42U, DC_SWITCHBOARD_4000A, DC_UPS_1000KVA } from "../src/seed/showcase-data-hall-parts";

test("AR3150 sheet dimensions, moving rail positions and loads are independent of project access", () => {
  for (const { definition } of [DC_SERVER_RACK_42U, DC_SWITCHBOARD_4000A, DC_UPS_1000KVA, DC_GENERATOR_2MW]) {
    partTypeDefinitionSchema.parse(definition);
    expect(partTypeIssues(definition)).toEqual([]);
    expect(partTypeImportReport(definition).problems).toEqual([]);
  }
  const d = DC_SERVER_RACK_42U.definition;
  expect(d.typeValues.cut_sheet).toContain("/AR3150");
  for (const depth of [261.9, 740, 914.9]) {
    const sized = { ...d, typeValues: { ...d.typeValues, it_load_kw: 16, mounting_depth: depth } };
    const shapes = resolveGeometry(sized);
    const bounds = localBounds(shapes);
    expect(bounds.min).toEqual([-375, -535, 0]);
    expect(bounds.max[2]).toBeCloseTo(1991.4);
    expect(bounds.max.slice(0, 2)).toEqual([375, 535]);
    expect(shapes.every(s => s.material && materialOf(s.material))).toBe(true);
    const rails = shapes.filter(s => s.kind === "box" && s.size[2] === 1866.9);
    expect(rails).toHaveLength(4);
    const ys = rails.map(s => s.kind === "box" ? s.center[1] : 0);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(depth);
    expect(resolveConnectors(sized).filter(c => c.systemKind === "power").map(c => c.flow)).toEqual([8000, 8000]);
  }
});

test("all 52 rack assemblies have independent A/B circuits and upstream route assignments", () => {
  const model = createShowcaseDemoModel("rack-power");
  const racks = Object.values(model.elements).filter(e => e.kind === "part" && (e.id.startsWith("dc-rack-") || e.id.startsWith("dc-mmr-rack-")));
  expect(racks).toHaveLength(52);
  const unique = new Set<string>();
  for (const rack of racks) {
    if (rack.kind !== "part") throw new Error("Expected rack");
    for (const path of ["a", "b"]) {
      const connector = "power_" + path;
      const link = model.elements[rack.served?.[connector] ?? ""];
      if (link?.kind !== "service_link") throw new Error("Missing feed " + rack.id + " " + path);
      unique.add(link.id);
      expect(link.members).toEqual([{ elementId: rack.id, connector }]);
      const source = model.elements[link.source.elementId];
      if (source?.kind !== "part") throw new Error("Missing UPS");
      expect(source.id).toMatch(new RegExp("^dc-ups-" + path));
      expect(source.feeds).toContain(link.id);
      const upstream = model.elements[source.served?.feeder ?? ""];
      if (upstream?.kind !== "service_link") throw new Error("Missing upstream feeder");
      expect(upstream.source.elementId).toBe("dc-swbd-" + path);
      for (const edge of [upstream, link]) {
        expect(edge.realizedBy?.length).toBeGreaterThanOrEqual(3);
        for (const id of edge.realizedBy ?? []) expect(model.elements[id]?.kind).toBe("run_segment");
      }
    }
  }
  expect(unique.size).toBe(104);
  const duplicate = executeCommand(model, { type: "create_service_link", linkId: "duplicate", sourceId: "dc-ups-b1",
    members: [{ elementId: "dc-rack-dh1-A1", connector: "power_a" }] });
  expect(duplicate.ok ? "allowed" : duplicate.error.code).toBe("in_use");
}, 180000);
