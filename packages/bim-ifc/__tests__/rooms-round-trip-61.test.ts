/**
 * @jest-environment node
 *
 * #61: every IfcSpace MutinyBIM writes has a body, its outline swept to a height: the stated ceiling height, then the
 * gap to the next higher level, then 9 ft (2743.2 mm) for display only, which the export report names. An architect's
 * room then comes back through importIfc with its number, name and outline.
 */
import { DEFAULT_SETTINGS, asRevision, gatedRecordFeatures, landImport, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { runScript, sliceModel, type ScriptDefinition } from "@permitzip/bim-script";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { exportIfc, importIfc, readStep } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import electricalRoom from "../../bim-script/examples/electrical-room";
import { num, ofType, ref, text } from "./a13a-ifc-support";

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const PROJECT = { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic examples" };
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function build(def: ScriptDefinition, after?: (m: Log) => void): Promise<ModelState> {
  const m = new Log({ modelId: "rooms-61", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const out = await runScript(def, { slice: sliceModel(m.head, def.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:rooms-61" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  for (const batch of out.batches) m.ok(batch);
  after?.(m);
  return m.head;
}

const rooms = (m: ModelState) => Object.values(m.elements).filter((e): e is Extract<BimElement, { kind: "room" }> => e.kind === "room");

function heightSources(source: string): string[] {
  const file = readStep(source);
  return ofType(file, "IFCPROPERTYSINGLEVALUE")
    .filter((p) => text(p, 0) === "BodyHeightSource")
    .map((p) => {
      const v = p.args[2];
      return v?.kind === "typed" && "value" in v.value ? String(v.value.value) : "?";
    });
}

describe("#61: rooms and spaces round-trip through IFC", () => {
  it("writes a body for every IfcSpace, and brings each architect's room back with its number, name and outline", async () => {
    const model = await build(electricalRoom);
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-09T00:00:00" });
    const file = readStep(out.text);
    const spaces = ofType(file, "IFCSPACE");
    expect(spaces.length).toBe(rooms(model).length);
    for (const sp of spaces) expect(ref(sp, 6)).toBeDefined();

    const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture"] });
    const landed = rooms(landImport(emptyModel(), back.records).model);
    const want = rooms(model).map((r) => ({ number: r.number, name: r.name, area: Math.round(r.areaSqM) })).sort((a, b) => a.number.localeCompare(b.number));
    const got = landed.map((r) => ({ number: r.number, name: r.name, area: Math.round(r.areaSqM) })).sort((a, b) => a.number.localeCompare(b.number));
    expect(got).toEqual(want);
  });

  it("names a 9 ft fallback in the report and on the space, when there's no ceiling height and no level above", async () => {
    const model = await build(electricalRoom);
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-09T00:00:00" });
    const warning = out.report.warnings.find((w) => /assumed 9 ft/.test(w));
    expect(warning).toMatch(/^2 rooms or spaces .* for display only; it isn't a modelled ceiling height$/);
    expect(heightSources(out.text)).toEqual(["Assumed 9 ft, display only", "Assumed 9 ft, display only"]);
  });

  it("uses the gap to the next higher level when there is one, with no warning", async () => {
    const model = await build(electricalRoom, (m) => m.ok({ type: "create_level", levelId: "L-up", name: "Level 2", elevationMm: 3600 }));
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-09T00:00:00" });
    expect(out.report.warnings.some((w) => /assumed 9 ft/.test(w))).toBe(false);
    expect(heightSources(out.text)).toEqual(["Level to level", "Level to level"]);
  });

  it("measures to the next building storey, not to a ceiling datum in between", async () => {
    const model = await build(electricalRoom, (m) => {
      m.ok({ type: "create_level", levelId: "L-clg", name: "L1 Ceiling", elevationMm: 2400, buildingStory: false });
      m.ok({ type: "create_level", levelId: "L-up", name: "Level 2", elevationMm: 3600 });
    });
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-09T00:00:00" });
    const file = readStep(out.text);
    const depths = ofType(file, "IFCSPACE").map((sp) => {
      const shape = file.entities.get(ref(sp, 6)!)!;
      const rep = file.entities.get((shape.args[2] as { kind: "list"; items: { kind: "ref"; id: number }[] }).items[0]!.id)!;
      const solid = file.entities.get((rep.args[3] as { kind: "list"; items: { kind: "ref"; id: number }[] }).items[0]!.id)!;
      return num(solid, 3);
    });
    expect(depths).toEqual([3600, 3600]);
  });

  it("keeps a room's shaft open, so its floor area survives the round trip", async () => {
    let net = 0;
    const model = await build(electricalRoom, (m) => {
      const room = rooms(m.head).find((r) => r.number === "101")!;
      const xs = room.outline.map((p) => p.x);
      const ys = room.outline.map((p) => p.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const hole = [{ x: cx - 500, y: cy - 500 }, { x: cx + 500, y: cy - 500 }, { x: cx + 500, y: cy + 500 }, { x: cx - 500, y: cy + 500 }];
      const levelId = Object.values(m.head.elements).find((e) => e.kind === "level")!.id;
      m.ok({ type: "set_element_placement", elementId: room.id, placement: { kind: "area", levelId, outline: room.outline, holes: [hole], offsetMm: 0, vertical: "bottom" } });
      net = rooms(m.head).find((r) => r.number === "101")!.areaSqM;
    });
    const gross = rooms(await build(electricalRoom)).find((r) => r.number === "101")!.areaSqM;
    expect(gross - net).toBeCloseTo(1, 3);
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-09T00:00:00" });
    const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture"] });
    const landed = rooms(landImport(emptyModel(), back.records).model).find((r) => r.number === "101")!;
    expect(landed.areaSqM).toBeCloseTo(net, 2);
  });
});
