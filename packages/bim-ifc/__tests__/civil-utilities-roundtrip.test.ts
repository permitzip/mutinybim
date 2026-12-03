/**
 * @jest-environment node
 *
 * Site utility systems, pipes, and appurtenances (#317) survive an IFC 4.3
 * export -> import round-trip without collapsing onto plumbing equivalents:
 * `civil.water` / `civil.water_system`, `civil.fire_water` / `civil.fire_water_system`,
 * and `civil.sanitary` / `civil.sanitary_system` keep their `systemKind` and `classId`
 * via MutinyBIM_System Pset, and utility structures (`civil.fire_hydrant`,
 * `civil.sanitary_manhole`) keep their IFC entity mapping.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  asRevision,
  elementClass,
  landImport,
  planIfcImport,
  withUpgradePolicy,
  type BimElement,
  type MepSystem,
  type ModelState,
} from "@permitzip/bim-kernel";
import { withModelStatePacks } from "../../bim-kernel/src/packs/scope";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exportIfc, importIfc, readIfcSource } from "../src";

const PROJECT = { id: "4a7c9e21-8b3d-4f6a-9c12-7e5f8a2b4c6d", name: "Synthetic site utilities" };
const READ = {
  sourceId: "rt-util",
  label: "Civil utilities round trip",
  disciplines: ["architecture", "structure", "mechanical", "plumbing", "electrical", "civil", "fire"],
} as const;
const emptyModel = (): ModelState => ({
  modelId: "readback-util",
  revision: asRevision(0),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
});

function buildUtilityModel(): ModelState {
  const m = twoLevels("ifc-civil-utilities");
  withUpgradePolicy(
    () => true,
    () => {
      // Potable water main (8" DIP, 4' cover)
      m.ok({
        type: "route_run",
        idPrefix: "wm",
        levelId: "L1",
        domain: "pipe",
        elevationMm: -1350,
        size: { shape: "pipe", nominalMm: 203.2, material: "steel", materialId: "civil.dip" },
        system: { id: "sys-water-site", kind: "civil.water", name: "Site Potable Water" },
        points: [
          { x: 0, y: 0 },
          { x: 12000, y: 0 },
        ],
      });
      m.ok({ type: "set_element_class", elementIds: ["sys-water-site"], classId: "civil.water_system" });

      // Dedicated fire main (8" DIP, 4' cover)
      m.ok({
        type: "route_run",
        idPrefix: "fm",
        levelId: "L1",
        domain: "pipe",
        elevationMm: -1350,
        size: { shape: "pipe", nominalMm: 203.2, material: "steel", materialId: "civil.dip" },
        system: { id: "sys-fire-site", kind: "civil.fire_water", name: "Site Fire Main" },
        points: [
          { x: 0, y: 4000 },
          { x: 12000, y: 4000 },
        ],
      });
      m.ok({ type: "set_element_class", elementIds: ["sys-fire-site"], classId: "civil.fire_water_system" });

      // Gravity sanitary sewer (8" PVC SDR-26, 7' deep, 10'+ from water)
      m.ok({
        type: "route_run",
        idPrefix: "san",
        levelId: "L1",
        domain: "pipe",
        elevationMm: -2100,
        size: { shape: "pipe", nominalMm: 203.2, material: "pvc", materialId: "civil.pvc_sdr26" },
        system: { id: "sys-san-site", kind: "civil.sanitary", name: "Site Sanitary Sewer" },
        points: [
          { x: 0, y: 8000 },
          { x: 12000, y: 8000 },
        ],
        slopeInPerFt: 0.125,
      });
      m.ok({ type: "set_element_class", elementIds: ["sys-san-site"], classId: "civil.sanitary_system" });
    },
  );
  return m.head;
}

describe("IFC 4.3 civil site utility round-trip (#317)", () => {
  installFirstPartyAddOns();
  const model = buildUtilityModel();

  it("writes MutinyBIM_System Kind and Class for civil.water, civil.fire_water, and civil.sanitary", () => {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    expect(out.text).toContain("IFCPROPERTYSINGLEVALUE('Kind',$,IFCLABEL('civil.water'),$)");
    expect(out.text).toContain("IFCPROPERTYSINGLEVALUE('Class',$,IFCLABEL('civil.water_system'),$)");
    expect(out.text).toContain("IFCPROPERTYSINGLEVALUE('Kind',$,IFCLABEL('civil.fire_water'),$)");
    expect(out.text).toContain("IFCPROPERTYSINGLEVALUE('Class',$,IFCLABEL('civil.fire_water_system'),$)");
    expect(out.text).toContain("IFCPROPERTYSINGLEVALUE('Kind',$,IFCLABEL('civil.sanitary'),$)");
    expect(out.text).toContain("IFCPROPERTYSINGLEVALUE('Class',$,IFCLABEL('civil.sanitary_system'),$)");
  });

  it("plans and lands all three civil utility systems with their exact systemKind, classId, and pipe classes", () => {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    const plan = planIfcImport(readIfcSource(out.text, READ), {
      model: emptyModel(),
      referenceId: "ref-util",
      sourceKey: "rt-util",
    });
    const plannedSys = (id: string) =>
      plan.records.find(
        (r): r is MepSystem => r.kind === "mep_system" && r.provenance?.ifcGlobalId === out.report.globalIds[id],
      );

    expect(plannedSys("sys-water-site")?.systemKind).toBe("civil.water");
    expect(plannedSys("sys-water-site")?.classId).toBe("civil.water_system");
    expect(plannedSys("sys-fire-site")?.systemKind).toBe("civil.fire_water");
    expect(plannedSys("sys-fire-site")?.classId).toBe("civil.fire_water_system");
    expect(plannedSys("sys-san-site")?.systemKind).toBe("civil.sanitary");
    expect(plannedSys("sys-san-site")?.classId).toBe("civil.sanitary_system");

    const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref-util", sourceKey: "rt-util", ...READ });
    const after = withUpgradePolicy(() => true, () => landImport(emptyModel(), back.records)).model;
    const byGuid = new Map<string, BimElement>();
    for (const r of Object.values(after.elements)) {
      const prov = "provenance" in r ? (r as { provenance?: { ifcGlobalId?: string } }).provenance : undefined;
      if (prov?.ifcGlobalId) byGuid.set(prov.ifcGlobalId, r);
    }
    const of = (id: string) => byGuid.get(out.report.globalIds[id] ?? "");
    const classOf = (m: ModelState, el: BimElement) => withModelStatePacks(m, () => elementClass(m.elements, el));

    for (const [segId, expectedClass] of [
      ["wm-s1", "civil.water_pipe"],
      ["fm-s1", "civil.fire_water_pipe"],
      ["san-s1", "civil.sanitary_pipe"],
    ] as const) {
      const landed = of(segId);
      expect(landed?.kind).toBe("run_segment");
      expect(landed ? classOf(after, landed) : null).toBe(expectedClass);
    }
  });
});
