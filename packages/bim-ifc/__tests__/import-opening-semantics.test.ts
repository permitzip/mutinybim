/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { landImport } from "@permitzip/bim-kernel";
import { DOOR_OPERATION_KEY, WINDOW_PARTITIONING_KEY } from "@permitzip/bim-pack-architecture";
import { importIfc } from "../src";
import { exported, ofType, text } from "./a13a-ifc-support";
import { hostModel, IfcText } from "./i9-fixtures";

type Kind = "door" | "window";
const level = "Level 1";

function building() {
  const f = IfcText.start();
  f.storey(level, 0);
  return { f, wall: f.wall(level, "Wall", [0, 0], 24_000, 200, 3200) };
}

/** Source geometry and fill relation shared by modern and legacy occurrence fixtures. */
function opening(f: IfcText, wall: number, kind: Kind, mark: string, x: number, modern = "", standardCase = false): number {
  const isDoor = kind === "door";
  const z = isDoor ? 0 : 900;
  const h = isDoor ? 2100 : 1200;
  const at = [x, 0, z] as const;
  const pos = f.place(f.storeyPlacements.get(level) ?? null, f.axis3(at));
  const hole = f.body([f.extrude(f.rect(900, 200), h)]);
  const voidElement = f.add("IFCOPENINGELEMENT", `${f.guid()},$,'Opening',$,$,#${pos},#${hole},$`);
  f.add("IFCRELVOIDSELEMENT", `${f.guid()},$,$,$,#${wall},#${voidElement}`);
  const shape = f.body([f.extrude(f.rect(900, 50), h)]);
  const source = f.product(level, `IFC${kind.toUpperCase()}${standardCase ? "STANDARDCASE" : ""}`, mark, at, shape, `${h}.,900.${modern ? `,${modern}` : ""}`, { tag: mark });
  f.add("IFCRELFILLSELEMENT", `${f.guid()},$,$,$,#${voidElement},#${source}`);
  return source;
}

function setType(f: IfcText, entity: string, source: number, args: string) {
  const type = f.add(entity, `${f.guid()},$,'Type',$,$,$,$,$,${args}`);
  f.add("IFCRELDEFINESBYTYPE", `${f.guid()},$,$,$,(#${source}),#${type}`);
}

function converted(f: IfcText, schema = "IFC4") {
  const host = hostModel();
  const plan = importIfc(f.text().replace("FILE_SCHEMA(('IFC4'))", `FILE_SCHEMA(('${schema}'))`), {
    model: host, referenceId: "ref", sourceKey: "v1", sourceId: "v1", label: "Openings", disciplines: ["architecture"],
  });
  const records = new Map(plan.records.filter((r) => r.kind === "opening").map((r) => [r.mark, r]));
  return { host, plan, notes: plan.report.notes, records };
}

beforeAll(() => installFirstPartyAddOns());

describe("standard IFC opening choices without a MutinyBIM property set", () => {
  it("reads modern occurrence enums, including the IFC4 StandardCase subtypes", () => {
    const { f, wall } = building();
    opening(f, wall, "door", "D", 3000, ".DOOR.,.DOUBLE_DOOR_SLIDING.,$", true);
    opening(f, wall, "window", "W", 7000, ".WINDOW.,.TRIPLE_PANEL_BOTTOM.,$", true);
    const { records, notes } = converted(f);
    expect(records.get("D")?.values?.[DOOR_OPERATION_KEY]).toBe("DOUBLE_DOOR_SLIDING");
    expect(records.get("W")?.values?.[WINDOW_PARTITIONING_KEY]).toBe("TRIPLE_PANEL_BOTTOM");
    expect(records.get("D")?.values?.[WINDOW_PARTITIONING_KEY]).toBeUndefined();
    expect(records.get("W")?.values?.[DOOR_OPERATION_KEY]).toBeUndefined();
    expect(notes).toEqual([]);
  });

  it("uses the matching type's enum before the occurrence and falls back when the type is NOTDEFINED", () => {
    const { f, wall } = building();
    const d = opening(f, wall, "door", "D", 3000, ".DOOR.,.SINGLE_SWING_LEFT.,$");
    setType(f, "IFCDOORTYPE", d, "$,.DOOR.,.FOLDING_TO_LEFT.,.F.,$");
    const w = opening(f, wall, "window", "W", 7000, ".WINDOW.,$, $");
    setType(f, "IFCWINDOWTYPE", w, "$,.WINDOW.,.DOUBLE_PANEL_HORIZONTAL.,.F.,$");
    const unset = opening(f, wall, "door", "D-own", 11000, ".DOOR.,.SLIDING_TO_RIGHT.,$");
    setType(f, "IFCDOORTYPE", unset, "$,.DOOR.,.NOTDEFINED.,.F.,$");
    const { records, notes } = converted(f, "IFC4X3_ADD2");
    expect(records.get("D")?.values?.[DOOR_OPERATION_KEY]).toBe("FOLDING_TO_LEFT");
    expect(records.get("W")?.values?.[WINDOW_PARTITIONING_KEY]).toBe("DOUBLE_PANEL_HORIZONTAL");
    expect(records.get("D-own")?.values?.[DOOR_OPERATION_KEY]).toBe("SLIDING_TO_RIGHT");
    expect(notes).toEqual([]);
  });

  it("reads the different IFC2X3 door and window style attribute positions", () => {
    const { f, wall } = building();
    const d = opening(f, wall, "door", "D", 3000);
    setType(f, "IFCDOORSTYLE", d, ".DOUBLE_DOOR_SINGLE_SWING.,.WOOD.,.F.,.T.");
    const w = opening(f, wall, "window", "W", 7000);
    setType(f, "IFCWINDOWSTYLE", w, ".ALUMINIUM.,.DOUBLE_PANEL_VERTICAL.,.F.,.T.");
    const { records, notes } = converted(f, "IFC2X3");
    expect(records.get("D")?.values?.[DOOR_OPERATION_KEY]).toBe("DOUBLE_DOOR_SINGLE_SWING");
    expect(records.get("W")?.values?.[WINDOW_PARTITIONING_KEY]).toBe("DOUBLE_PANEL_VERTICAL");
    expect(notes).toEqual([]);
  });

  it("reports unsupported and user-defined authoritative values instead of using a lower-priority guess", () => {
    const { f, wall } = building();
    const d = opening(f, wall, "door", "D", 3000, ".DOOR.,.FOLDING_TO_LEFT.,$");
    setType(f, "IFCDOORTYPE", d, "$,.DOOR.,.LIFTING_HORIZONTAL.,.F.,$");
    const w = opening(f, wall, "window", "W", 7000, ".WINDOW.,.USERDEFINED.,'Corner glazing'");
    f.pset("MutinyBIM_Architecture", [w], { PartitioningType: "SINGLE_PANEL" });
    opening(f, wall, "window", "Unstated", 11_000, ".WINDOW.,.NOTDEFINED.,$");
    const { records, notes } = converted(f, "IFC4X3_ADD2");
    expect(records.size).toBe(3);
    expect(records.get("D")?.values?.[DOOR_OPERATION_KEY]).toBeUndefined();
    expect(records.get("W")?.values?.[WINDOW_PARTITIONING_KEY]).toBeUndefined();
    expect(records.get("Unstated")?.values?.[WINDOW_PARTITIONING_KEY]).toBeUndefined();
    expect(notes).toEqual([
      "D: this model doesn't have “LIFTING_HORIZONTAL” as a choice for operation",
      "W: this model doesn't have “Corner glazing” as a choice for partitioning",
    ]);
  });

  it("uses the legacy property-set mapping only when no standard value is available", () => {
    const { f, wall } = building();
    const d = opening(f, wall, "door", "D", 3000, ".DOOR.,.NOTDEFINED.,$");
    f.pset("MutinyBIM_Architecture", [d], { OperationType: "SLIDING_TO_LEFT" });
    const { records } = converted(f);
    expect(records.get("D")?.values?.[DOOR_OPERATION_KEY]).toBe("SLIDING_TO_LEFT");
  });

  it("does not turn unsupported or unstated imported door operations into a left swing on export", () => {
    const { f, wall } = building();
    opening(f, wall, "door", "Custom", 3000, ".DOOR.,.USERDEFINED.,'Counterbalanced side panel'");
    opening(f, wall, "door", "Unstated", 7000, ".DOOR.,.NOTDEFINED.,$");
    const handed = opening(f, wall, "door", "Handed", 11_000, ".DOOR.,.NOTDEFINED.,$");
    f.pset("MutinyBIM_Architecture", [handed], { Handing: "RH" });
    const { host, plan } = converted(f, "IFC4X3_ADD2");
    const landed = landImport(host, plan.records);
    expect(landed.dropped).toEqual([]);
    const { file } = exported(landed.model);
    const operations = Object.fromEntries(ofType(file, "IFCDOOR").map((e) => [text(e, 2), text(e, 11)]));
    expect(operations).toEqual({ Custom: "NOTDEFINED", Unstated: "NOTDEFINED", Handed: "SINGLE_SWING_RIGHT" });
  });
});
