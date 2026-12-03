/**
 * @jest-environment node
 */
import {
  asElementId,
  asRevision,
  buildSheetSceneFor,
  commandSchema,
  DEFAULT_SETTINGS,
  documentIndex,
  drawScheduleView,
  evaluateSchedule,
  executeCommand,
  keynoteOf,
  planAutoTags,
  scheduleV2Paper,
  tagLines,
  withUpgradePolicy,
  type ModelState,
  type PartTypeDefinition,
  type Primitive,
  type ScheduleDefinition,
} from "../src";
import { scheduleV1ToV2 } from "../src/schedules/engine";

function step(m: ModelState, command: Record<string, unknown> & { type: string }): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(m, commandSchema.parse(command)));
  if (r.ok === false) throw new Error(`${command.type} failed: ${r.error.code} ${r.error.message}`);
  return { ...r.model, revision: (m.revision + 1) as ModelState["revision"] };
}

const EQUIP_DEF: PartTypeDefinition = {
  familyName: "Energy Recovery Ventilator",
  typeName: "ECV-20-HF (1,220 CFM)",
  typeMark: "ERV-A",
  category: "mechanical_equipment",
  geometry: [{ kind: "box", center: [0, 0, 500], size: [1000, 800, 1000] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
  connectors: [
    { id: "sa", label: "Supply", domain: "duct", systemKind: "supply_air", position: [500, 0, 500], direction: [1, 0, 0], shape: "rect", width: 350, height: 350, flow: 1220 },
  ],
  typeParams: [],
  instanceParams: [],
  typeValues: {},
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "1.0.0" },
};

const TERM_DEF: PartTypeDefinition = {
  familyName: "Supply Diffuser",
  typeName: "TMS 24x24",
  typeMark: "SD-1",
  category: "air_terminal",
  geometry: [{ kind: "box", center: [0, 0, 0], size: [600, 600, 150] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
  connectors: [
    { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", position: [0, 0, 75], direction: [0, 0, 1], shape: "round", diameter: 250, flow: 400 },
  ],
  typeParams: [],
  instanceParams: [],
  typeValues: {},
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "1.0.0" },
};

function seededModel(): ModelState {
  let m: ModelState = { modelId: "test-huddle-fixes", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = step(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = step(m, {
    type: "save_part_types",
    types: [
      { typeId: "pt-erv", definition: EQUIP_DEF },
      { typeId: "pt-sd", definition: TERM_DEF },
    ],
  });
  m = step(m, { type: "place_part", partId: "erv-1", typeId: "pt-erv", levelId: "L1", position: { x: 1000, y: 1000 }, mark: "ERV-1" });
  m = step(m, { type: "place_part", partId: "sd-1", typeId: "pt-sd", levelId: "L1", position: { x: 4000, y: 1000 }, mark: "SD-1" });
  m = step(m, { type: "create_view", viewId: "v-plan", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "L1", scale: 48 } });
  m = step(m, { type: "create_sheet", sheetId: "s-1", number: "M-101", name: "Mechanical Plan" });
  m = step(m, { type: "place_viewport", viewportId: "vp-plan", sheetId: "s-1", viewId: "v-plan", center: { x: 300, y: 260 } });
  return m;
}

describe("Issue #391: delete_elements cleans up drawing_item tags referencing deleted targets", () => {
  it("cascade-deleting parts removes their auto-tags and leaves zero [?] boxes on the sheet", () => {
    let m = seededModel();
    const auto = planAutoTags(m, "v-plan", { idPrefix: "atag-", categories: ["equipment", "air_terminal"] });
    expect(auto.items.length).toBe(2);
    for (const item of auto.items) {
      m = step(m, {
        type: "add_drawing_item",
        itemId: item.itemId,
        ownerId: "v-plan",
        shape: "tag",
        points: [item.at],
        tag: item.tag,
      });
    }

    const ervTags = documentIndex(m).tagsByElement.get("erv-1") ?? [];
    const sdTags = documentIndex(m).tagsByElement.get("sd-1") ?? [];
    expect(ervTags).toHaveLength(1);
    expect(sdTags).toHaveLength(1);

    m = step(m, { type: "delete_elements", ids: [asElementId("erv-1")], policy: "cascade" });

    expect(m.elements["erv-1"]).toBeUndefined();
    expect(m.elements[ervTags[0]!.id]).toBeUndefined();
    expect(documentIndex(m).tagsByElement.get("erv-1")).toBeUndefined();
    // Unrelated tag on surviving part stays intact.
    expect(m.elements[sdTags[0]!.id]).toBeDefined();

    const scene = buildSheetSceneFor(m, "s-1", { projectName: "Test" });
    const questionTexts = scene.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text" && p.text.trim() === "?");
    expect(questionTexts).toEqual([]);
  });

  it("cascade-deleting a part_type removes transitive part instances and their tags", () => {
    let m = seededModel();
    m = step(m, {
      type: "add_drawing_item",
      itemId: "tag-erv",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 1500, y: 1500 }],
      tag: { elementId: "erv-1", template: "mark", leader: true },
    });
    expect(m.elements["tag-erv"]).toBeDefined();

    m = step(m, { type: "delete_elements", ids: [asElementId("pt-erv")], policy: "cascade" });

    expect(m.elements["pt-erv"]).toBeUndefined();
    expect(m.elements["erv-1"]).toBeUndefined();
    expect(m.elements["tag-erv"]).toBeUndefined();
  });

  it("tags do not block disconnect/refuse deletes and are cleaned up on successful delete", () => {
    let m = seededModel();
    m = step(m, {
      type: "add_drawing_item",
      itemId: "tag-sd",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 4500, y: 1500 }],
      tag: { elementId: "sd-1", template: "mark", leader: false },
    });

    // Unconnected part with a tag succeeds under policy: "refuse" and removes its tag.
    const afterRefuse = step(m, { type: "delete_elements", ids: [asElementId("sd-1")], policy: "refuse" });
    expect(afterRefuse.elements["sd-1"]).toBeUndefined();
    expect(afterRefuse.elements["tag-sd"]).toBeUndefined();

    // Connected element refused under policy: "refuse" leaves both element and tag untouched.
    let connected = step(m, {
      type: "route_run",
      idPrefix: "run-1",
      domain: "duct",
      system: { id: "sys-sa", kind: "supply_air", name: "Supply Air" },
      levelId: "L1",
      size: { shape: "rect", width: 350, height: 350 },
      points: [
        { x: 1500, y: 1000, z: 500 },
        { x: 3000, y: 1000, z: 500 },
      ],
      from: { kind: "part", partId: "erv-1", connectorId: "sa" },
    });
    const segId = Object.keys(connected.elements).find((id) => connected.elements[id]?.kind === "run_segment")!;
    connected = step(connected, {
      type: "add_drawing_item",
      itemId: "tag-seg",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 2250, y: 1200 }],
      tag: { elementId: segId, template: "auto", leader: true },
    });

    const refused = executeCommand(connected, commandSchema.parse({ type: "delete_elements", ids: [asElementId("erv-1")], policy: "refuse" }));
    expect(refused.ok).toBe(false);
    expect(connected.elements["tag-seg"]).toBeDefined();

    // Disconnecting the routed duct segment removes the segment and its tag without leaving a [?] orphan.
    connected = step(connected, { type: "delete_elements", ids: [asElementId(segId)], policy: "disconnect" });
    expect(connected.elements[segId]).toBeUndefined();
    expect(connected.elements["tag-seg"]).toBeUndefined();
  });
});

describe("Issue #392: V1 schedule column type_name and type_mark print on views/sheets", () => {
  it("populates type_name and type_mark identically in V1 schedule evaluation, sheet rendering, and V2 upgrade", () => {
    let m = seededModel();
    const def: ScheduleDefinition = {
      category: "mechanical_equipment",
      title: "Mechanical Equipment Schedule",
      columns: [
        { field: "mark", heading: "MARK" },
        { field: "type_name", heading: "TYPE NAME" },
        { field: "type_mark", heading: "TYPE MARK" },
      ],
    };
    m = step(m, { type: "create_view", viewId: "v-sched", name: "Equipment Schedule", viewType: "schedule", props: { schedule: def } });
    m = step(m, { type: "place_viewport", viewportId: "vp-sched", sheetId: "s-1", viewId: "v-sched", center: { x: 650, y: 260 } });

    const v1 = evaluateSchedule(m, def);
    expect(v1.rows).toEqual([["ERV-1", "ECV-20-HF (1,220 CFM)", "ERV-A"]]);

    const v2 = scheduleV2Paper(m, scheduleV1ToV2(def));
    expect(v2.kind).toBe("list");
    if (v2.kind === "list") {
      expect(v2.table.evaluated.rows).toEqual([["ERV-1", "ECV-20-HF (1,220 CFM)", "ERV-A"]]);
    }

    const prims: Primitive[] = [];
    drawScheduleView(prims, m, { schedule: def }, { x: 10, y: 20 });
    const texts = prims.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text").map((p) => p.text);
    expect(texts).toContain("ECV-20-HF (1,220 CFM)");
    expect(texts).toContain("ERV-A");

    const sheetScene = buildSheetSceneFor(m, "s-1", { projectName: "Test" });
    const sheetTexts = sheetScene.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text").map((p) => p.text);
    expect(sheetTexts).toContain("ECV-20-HF (1,220 CFM)");
  });
});

describe("Keynotes on placed parts (set_element_values + keynote tag cleanup)", () => {
  it("allows setting and clearing keynote on a part, renders its keynote tag, and deletes the tag when the part is removed", () => {
    let m = seededModel();
    m = step(m, { type: "set_element_values", elementIds: ["erv-1"], values: { keynote: "M1" } });
    expect(keynoteOf(m.elements["erv-1"]!)).toBe("M1");

    m = step(m, {
      type: "add_drawing_item",
      itemId: "ktag-erv",
      ownerId: "v-plan",
      shape: "tag",
      points: [{ x: 2500, y: 2200 }],
      tag: { elementId: "erv-1", template: "fields", fields: ["keynote"], leader: true },
    });
    expect(tagLines(m, { elementId: "erv-1", template: "fields", fields: ["keynote"], leader: true })).toEqual(["M1"]);

    m = step(m, { type: "delete_elements", ids: ["erv-1"], policy: "cascade" });
    expect(m.elements["ktag-erv"]).toBeUndefined();
  });
});
