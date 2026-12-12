// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Regression tests for #911 (unmarked equipment supply_air coupler ports),
 * connector-scoped coupling roles (VAV reheat, return/exhaust/hydronic return
 * roots, condensate drain non-couplers), multi-source parallel hydronic headers,
 * and multi-hop HVAC schematic focus scope.
 */
import {
  asElementId,
  connectorRoleOf,
  DIAGRAM_GRAPH_POINT,
  NETWORK_COUPLING_POINT,
  SCHEMATIC_ROLE_GLYPH_POINT,
  type BimElement,
  type ElementId,
  type MepSystem,
  type PartInstance,
  type PartTypeDefinition,
  type PartTypeElement,
  type RunSegment,
  type ServiceLink,
} from "@permitzip/bim-kernel";
import { contribute, definePack, MECHANICAL_MANIFEST, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { AIR_HYDRONIC_COUPLING, MECHANICAL_NETWORK_COUPLINGS } from "../src/connections/couplings";
import { HYDRONIC_SCHEMATIC_GRAPH_ROW, hydronicSchematicGraph } from "../src/diagrams/hydronic-schematic";
import { HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW, hvacSystemSchematicGraph } from "../src/diagrams/hvac-system-schematic";
import { MECHANICAL_SCHEMATIC_GLYPHS } from "../src/diagrams/schematic-glyphs";

const L1 = asElementId("lvl-1");

function mechPackSet(): PackSet {
  const pack = definePack(MECHANICAL_MANIFEST, [
    contribute(SCHEMATIC_ROLE_GLYPH_POINT, MECHANICAL_SCHEMATIC_GLYPHS),
    contribute(NETWORK_COUPLING_POINT, MECHANICAL_NETWORK_COUPLINGS),
    contribute(DIAGRAM_GRAPH_POINT, [HYDRONIC_SCHEMATIC_GRAPH_ROW, HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW]),
  ]);
  return PackSet.create([pack]);
}

function makePartType(id: string, definition: PartTypeDefinition): PartTypeElement {
  return { id: asElementId(id), version: 1, authoredRev: {}, kind: "part_type", definition };
}

function makePart(
  id: string,
  typeId: string,
  mark: string,
  links?: Readonly<Record<string, { readonly elementId: ElementId; readonly port: string }>>,
): PartInstance {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "part",
    typeId: asElementId(typeId),
    levelId: L1,
    position: { x: 0, y: 0 },
    offsetMm: 0,
    rotationDeg: 0,
    mark,
    values: {},
    ...(links ? { links } : {}),
  };
}

function baseDef(familyName: string, connectors: PartTypeDefinition["connectors"]): PartTypeDefinition {
  return {
    familyName,
    typeName: "Standard",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors,
    geometry: [{ kind: "box", center: [0, 0, 500], size: [1000, 1000, 1000] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1000, 1000] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
  };
}

describe("mechanical couplings (#911) and multi-source schematics", () => {
  it("#911: unmarked supply_air port on a water-to-air heat pump resolves as source, not load", () => {
    const wshpType = makePartType(
      "test:wshp@1",
      baseDef("Water-to-Air Heat Pump", [
        // Unmarked supply_air duct port (no flowDirection), like Station 9 HP-1
        { id: "supply", label: "SA", domain: "duct", systemKind: "supply_air", position: [500, 0, 500], direction: [1, 0, 0], shape: "rect", width: 500, height: 350 },
        { id: "return", label: "RA", domain: "duct", systemKind: "return_air", flowDirection: "in", position: [-500, 0, 500], direction: [-1, 0, 0], shape: "rect", width: 500, height: 350 },
        { id: "cw_in", label: "CWS", domain: "pipe", systemKind: "hydronic_supply", flowDirection: "in", position: [0, 500, 200], direction: [0, 1, 0], shape: "round", diameter: 32 },
        { id: "cw_out", label: "CWR", domain: "pipe", systemKind: "hydronic_return", flowDirection: "out", position: [100, 500, 200], direction: [0, 1, 0], shape: "round", diameter: 32 },
      ]),
    );
    const hp1 = makePart("hp-1", wshpType.id, "HP-1");
    const elements: Record<string, BimElement> = { [wshpType.id]: wshpType, [hp1.id]: hp1 };

    withPackSet(mechPackSet(), () => {
      expect(connectorRoleOf(elements, hp1, "supply")).toBe("source");
      expect(connectorRoleOf(elements, hp1, "return")).toBe("source");
      expect(connectorRoleOf(elements, hp1, "cw_in")).toBe("load");
      expect(connectorRoleOf(elements, hp1, "cw_out")).toBe("load");
    });
  });

  it("VAV reheat box does not hijack supply_air as a competing source, and DX condensate drain is not a coupler", () => {
    const vavType = makePartType(
      "test:vav-reheat@1",
      baseDef("VAV Reheat Box", [
        { id: "inlet", label: "In", domain: "duct", systemKind: "supply_air", flowDirection: "in", position: [-300, 0, 200], direction: [-1, 0, 0], shape: "round", diameter: 250 },
        { id: "outlet", label: "Out", domain: "duct", systemKind: "supply_air", flowDirection: "out", position: [300, 0, 200], direction: [1, 0, 0], shape: "rect", width: 350, height: 250 },
        { id: "hw_in", label: "HWS", domain: "pipe", systemKind: "heating_water_supply", flowDirection: "in", position: [0, 300, 200], direction: [0, 1, 0], shape: "round", diameter: 20 },
      ]),
    );
    const dxCondType = makePartType(
      "test:dx-rtu@1",
      baseDef("DX Split Unit", [
        { id: "sa_out", label: "SA", domain: "duct", systemKind: "supply_air", flowDirection: "out", position: [500, 0, 500], direction: [1, 0, 0], shape: "rect", width: 400, height: 300 },
        { id: "cond", label: "Condensate", domain: "pipe", systemKind: "condensate", flowDirection: "out", position: [0, -500, 100], direction: [0, -1, 0], shape: "round", diameter: 25 },
      ]),
    );
    const vav = makePart("vav-1", vavType.id, "VAV-1");
    const dx = makePart("dx-1", dxCondType.id, "RTU-DX");
    const elements: Record<string, BimElement> = {
      [vavType.id]: vavType,
      [dxCondType.id]: dxCondType,
      [vav.id]: vav,
      [dx.id]: dx,
    };

    withPackSet(mechPackSet(), () => {
      // VAV inlet/outlet must NOT become competing supply sources
      expect(connectorRoleOf(elements, vav, "inlet")).not.toBe("source");
      expect(connectorRoleOf(elements, vav, "hw_in")).toBe("load");
      // DX with condensate drain only must NOT match air-hydronic coupling
      expect(AIR_HYDRONIC_COUPLING.couples(elements, dx)).toBe(false);
    });
  });

  it("parallel chillers on a shared CWS header do not fabricate a chiller-to-chiller edge", () => {
    const chType = makePartType(
      "test:chiller@1",
      baseDef("Air-Cooled Chiller", [
        { id: "cws_out", label: "CWS", domain: "pipe", systemKind: "chilled_water_supply", flowDirection: "out", position: [500, 0, 200], direction: [1, 0, 0], shape: "round", diameter: 100 },
        { id: "cwr_in", label: "CWR", domain: "pipe", systemKind: "chilled_water_return", flowDirection: "in", position: [-500, 0, 200], direction: [-1, 0, 0], shape: "round", diameter: 100 },
      ]),
    );
    const ahuType = makePartType(
      "test:ahu@1",
      baseDef("Air Handling Unit", [
        { id: "cws_in", label: "CWS", domain: "pipe", systemKind: "chilled_water_supply", flowDirection: "in", position: [-500, 0, 200], direction: [-1, 0, 0], shape: "round", diameter: 100 },
        { id: "sa_out", label: "SA", domain: "duct", systemKind: "supply_air", flowDirection: "out", position: [500, 0, 500], direction: [1, 0, 0], shape: "rect", width: 600, height: 400 },
      ]),
    );
    const sys: MepSystem = { id: asElementId("sys-cws"), version: 1, authoredRev: {}, kind: "mep_system", name: "CWS", domain: "pipe", systemKind: "chilled_water_supply" };
    const ch1 = makePart("ch-1", chType.id, "CH-1", { cws_out: { elementId: asElementId("p-1"), port: "start" } });
    const ch2 = makePart("ch-2", chType.id, "CH-2", { cws_out: { elementId: asElementId("p-2"), port: "start" } });
    const ahu = makePart("ahu-1", ahuType.id, "AHU-1", { cws_in: { elementId: asElementId("p-3"), port: "end" } });
    const seg = (
      id: string,
      start: { elementId: ElementId; port: string },
      end: { elementId: ElementId; port: string },
      branches: RunSegment["branches"] = [],
    ): RunSegment => ({
      id: asElementId(id),
      version: 1,
      authoredRev: {},
      kind: "run_segment",
      domain: "pipe",
      systemId: sys.id,
      levelId: L1,
      start: { x: 0, y: 0, z: 200 },
      end: { x: 1000, y: 0, z: 200 },
      size: { shape: "round", diameter: 100 },
      links: { start, end },
      branches,
      flow: 100,
    });
    // Parallel header: CH-1 -> p-1 -> tee on p-2 (which starts at CH-2) -> p-3 -> AHU-1
    const p1 = seg("p-1", { elementId: ch1.id, port: "cws_out" }, { elementId: asElementId("p-2"), port: "branch-1" });
    const p2 = seg(
      "p-2",
      { elementId: ch2.id, port: "cws_out" },
      { elementId: asElementId("p-3"), port: "start" },
      [asElementId("p-1")],
    );
    const p3 = seg("p-3", { elementId: asElementId("p-2"), port: "end" }, { elementId: ahu.id, port: "cws_in" });
    const elements: Record<string, BimElement> = {
      [chType.id]: chType,
      [ahuType.id]: ahuType,
      [sys.id]: sys,
      [ch1.id]: ch1,
      [ch2.id]: ch2,
      [ahu.id]: ahu,
      [p1.id]: p1,
      [p2.id]: p2,
      [p3.id]: p3,
    };

    withPackSet(mechPackSet(), () => {
      const g = hydronicSchematicGraph(elements);
      const edges = g.edges ?? [];
      const chToCh = edges.filter((e) => (e.fromNodeId === ch1.id && e.toNodeId === ch2.id) || (e.fromNodeId === ch2.id && e.toNodeId === ch1.id));
      expect(chToCh).toEqual([]);
      expect(edges.some((e) => e.fromNodeId === ch1.id && e.toNodeId === ahu.id)).toBe(true);
      expect(edges.some((e) => e.fromNodeId === ch2.id && e.toNodeId === ahu.id)).toBe(true);
    });
  });

  it("hvacSystemSchematicGraph focus scope traverses multi-hop upstream and downstream chains", () => {
    const chType = makePartType("test:ch@1", baseDef("Chiller", [{ id: "out", label: "Out", domain: "pipe", systemKind: "chilled_water_supply", flowDirection: "out", position: [0, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 100 }]));
    const pumpType = makePartType("test:p@1", baseDef("CHW Pump", [{ id: "in", label: "In", domain: "pipe", systemKind: "chilled_water_supply", flowDirection: "in", position: [0, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 100 }, { id: "out", label: "Out", domain: "pipe", systemKind: "chilled_water_supply", flowDirection: "out", position: [0, 0, 0], direction: [1, 0, 0], shape: "round", diameter: 100 }]));
    const ahuType = makePartType("test:ahu2@1", baseDef("AHU", [{ id: "in", label: "In", domain: "pipe", systemKind: "chilled_water_supply", flowDirection: "in", position: [0, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 100 }, { id: "out", label: "Out", domain: "duct", systemKind: "supply_air", flowDirection: "out", position: [0, 0, 0], direction: [1, 0, 0], shape: "rect", width: 500, height: 300 }]));
    const vavType = makePartType("test:vav2@1", baseDef("VAV Box", [{ id: "in", label: "In", domain: "duct", systemKind: "supply_air", flowDirection: "in", position: [0, 0, 0], direction: [-1, 0, 0], shape: "round", diameter: 250 }]));
    const ch = makePart("ch-1", chType.id, "CH-1");
    const pump = makePart("p-1", pumpType.id, "P-1");
    const ahu = makePart("ahu-1", ahuType.id, "AHU-1");
    const vav = makePart("vav-1", vavType.id, "VAV-1");
    const mkLink = (id: string, src: ElementId, dst: ElementId, service: string): ServiceLink => ({
      id: asElementId(id),
      version: 1,
      authoredRev: {},
      kind: "service_link",
      trade: "mechanical",
      adapter: "mechanical",
      role: "feeder",
      source: { elementId: src, port: "out", positions: [] },
      members: [{ elementId: dst, connector: "in" }],
      description: id,
      design: { mechanical: { kind: "flow", service } },
    });
    const l1 = mkLink("l-1", ch.id, pump.id, "chilled_water_supply");
    const l2 = mkLink("l-2", pump.id, ahu.id, "chilled_water_supply");
    const l3 = mkLink("l-3", ahu.id, vav.id, "supply_air");
    const elements: Record<string, BimElement> = {
      [chType.id]: chType,
      [pumpType.id]: pumpType,
      [ahuType.id]: ahuType,
      [vavType.id]: vavType,
      [ch.id]: ch,
      [pump.id]: pump,
      [ahu.id]: ahu,
      [vav.id]: vav,
      [l1.id]: l1,
      [l2.id]: l2,
      [l3.id]: l3,
    };

    withPackSet(mechPackSet(), () => {
      const g = hvacSystemSchematicGraph(elements, { systemScope: "AHU-1" });
      const nodeIds = new Set(g.roots.map((n) => n.elementId));
      expect(nodeIds.has(ch.id)).toBe(true);
      expect(nodeIds.has(pump.id)).toBe(true);
      expect(nodeIds.has(ahu.id)).toBe(true);
      expect(nodeIds.has(vav.id)).toBe(true);
    });
  });
});
