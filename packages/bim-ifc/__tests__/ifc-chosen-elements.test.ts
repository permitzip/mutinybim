/**
 * @jest-environment node
 *
 * IFC of chosen pieces (#2382): an `elements` scope writes exactly the chosen slabs and run segments, their storeys
 * and the site, read back by the importer's own reader, and a whole-model export through the format point stays
 * byte-identical to `exportIfc`. Anything the slice can't write is refused in words before a byte is written.
 *
 * Fails on main: the IFC target takes the whole model only, so every `elements` scope is refused.
 */
import { IFC_CHOSEN_SAMPLES, createShowcaseDemoModel, showcaseIfcChosenRows } from "@permitzip/bim-first-party/seed";
import { activeClassRegistry, asElementId, withPackClasses, type BimElement, type ImportProduct, type ModelState } from "@permitzip/bim-kernel";
import { ExportTargetError, exportTo } from "@permitzip/bim-kernel/formats";
import { IFC_EXPORT_TARGET, danglingReferences, entityCounts, exportIfc, exportIfcSelection, readIfcSource, readStep, rootedEntities } from "../src";

const project = { id: "proj-chosen", name: "Showcase", number: "SC-1" };
const TIME_STAMP = "2026-12-24T00:00:00Z";
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

let model: ModelState;
let full: ReturnType<typeof exportIfc>;
beforeAll(() => {
  model = createShowcaseDemoModel("ifc-chosen");
  full = exportIfc({ model, project, timeStamp: TIME_STAMP });
}, 240_000);

const chosen = (ids: readonly string[], on: ModelState = model) =>
  exportTo("ifc", { model: on, project, timeStamp: TIME_STAMP, scope: { kind: "elements", ids: ids.map(asElementId) } });

it("writes a whole model through the format point byte for byte as exportIfc does", () => {
  const via = exportTo("ifc", { model, project, timeStamp: TIME_STAMP, scope: { kind: "model" } });
  expect(decode(via.bytes)).toBe(full.text);
});

it.each(IFC_CHOSEN_SAMPLES.map((s) => [s.name, s] as const))("writes the %s sample as G-926 says: its pieces, their storey and the site", (_name, sample) => {
  const out = chosen(sample.elements);
  const text = decode(out.bytes);
  const file = readStep(text);
  expect(danglingReferences(file)).toEqual([]);
  const counts = entityCounts(file);
  expect(counts.IFCSITE).toBe(1);
  expect(counts.IFCBUILDINGSTOREY).toBe(1);
  expect(counts.IFCSLAB).toBe(1);
  expect(counts.IFCSPACE ?? 0).toBe(0);
  expect(counts.IFCWALL ?? 0).toBe(0);
  // The products are the chosen ones, with the GlobalIds a whole-model export gives them. A segment brings its two
  // ports and the group it belongs to; neither is a product of the building.
  const ids = full.report.globalIds;
  const products = rootedEntities(file).filter((e) => !/^IFC(PROJECT|SITE|BUILDING|BUILDINGSTOREY|REL.*|.*TYPE|PROPERTYSET|ELEMENTQUANTITY|COVERING|DISTRIBUTIONPORT|GROUP)$/.test(e.type));
  expect(products.map((e) => e.globalId).sort()).toEqual(sample.elements.map((id) => ids[id]).sort());
  if (sample.name === "studio") {
    expect(counts.IFCDUCTSEGMENT).toBe(1);
    expect(counts.IFCCOVERING).toBe(1);
  } else {
    expect(counts.IFCCABLECARRIERSEGMENT).toBe(1);
    expect(counts.IFCCOVERING ?? 0).toBe(0);
  }
  expect(counts.IFCDISTRIBUTIONPORT).toBe(2);
  expect(out.row.summary).toMatch(/^2 chosen products.* on 1 storey, with the site/);
  // The sheet's rows are these files.
  expect(showcaseIfcChosenRows().find((r) => r.file === `${sample.name}-sample.ifc`)?.chosen).toBe(sample.elements.join(", "));
}, 120_000);

/**
 * What a smaller file can say the same way. Its storey has its own GlobalId, and what the piece joins is not in it: the
 * neighbours its ports connect to, the taps other runs make into it, and the system that groups them. The piece's own
 * two ends are compared on their own.
 */
const comparable = (p: ImportProduct | undefined) => p && { ...p, storeyId: undefined, ports: undefined, groupIds: undefined };
const ends = (p: ImportProduct | undefined) => p?.ports.filter((port) => port.name === "Start" || port.name === "End").map((port) => ({ ...port, connectedTo: undefined }));

it("reads back each chosen piece as the importer reads it from a whole-model file", () => {
  const read = (text: string) => readIfcSource(text, { sourceId: "chosen", label: "Chosen", disciplines: ["architecture"] });
  const whole = new Map(read(full.text).products.map((p) => [p.sourceId, p]));
  for (const sample of IFC_CHOSEN_SAMPLES) {
    const part = read(decode(chosen(sample.elements).bytes));
    expect(part.storeys.map((s) => [s.name, s.elevationMm])).toEqual([["Level 1", 0]]);
    for (const id of sample.elements) {
      const guid = full.report.globalIds[id];
      const mine = part.products.find((p) => p.sourceId === guid);
      const theirs = guid ? whole.get(guid) : undefined;
      expect(mine).toBeDefined();
      expect(comparable(mine)).toEqual(comparable(theirs));
      expect(ends(mine)).toEqual(ends(theirs));
      expect(mine?.groupIds.every((g) => theirs?.groupIds.includes(g))).toBe(true);
    }
  }
}, 240_000);

describe("whole-model identity in chosen exports", () => {
  function twoSlabs() {
    const source = model.elements["slab-dh-l1"];
    if (source?.kind !== "slab" || !source.placement?.levelId) throw new Error("Expected a placed slab");
    const level = model.elements[source.placement.levelId];
    if (level?.kind !== "level") throw new Error("Expected its storey");
    const type = { kind: "element_type" as const, id: asElementId("shared"), name: "Shared slab", version: 1, authoredRev: {}, forKinds: ["slab"] };
    const first = { ...source, id: asElementId("first"), typeId: type.id };
    const second = { ...source, id: asElementId("second"), typeId: type.id };
    return { first, second, type, level };
  }

  it("keeps the ROOF type GlobalId when a FLOOR of the same type sorts first", () => {
    const { first, second, type, level } = twoSlabs();
    const registry = withPackClasses(activeClassRegistry(), [
      { id: "sample.floor", label: "Floor slab", discipline: "architecture", ifc: { entity: "IfcSlab", typeEntity: "IfcSlabType", predefinedType: "FLOOR" } },
      { id: "sample.roof", label: "Roof slab", discipline: "architecture", ifc: { entity: "IfcSlab", typeEntity: "IfcSlabType", predefinedType: "ROOF" } },
    ]);
    const floor = { ...first, classId: "sample.floor" };
    const roof = { ...second, classId: "sample.roof" };
    const on: ModelState = { ...model, connections: [], elements: { [level.id]: level, shared: type, second: roof, first: floor } };
    const options = { model: on, project, registry, timeStamp: TIME_STAMP };
    const types = (text: string) => {
      const file = readStep(text);
      return rootedEntities(file).filter((e) => e.type === "IFCSLABTYPE").map((e) => ({
        variant: file.entities.get(e.id)?.args[9], guid: e.globalId,
      }));
    };
    const both = types(exportIfc(options).text);
    expect(both.map((t) => t.variant)).toEqual([{ kind: "enum", value: "FLOOR" }, { kind: "enum", value: "ROOF" }]);
    expect(both[0]?.guid).not.toEqual(both[1]?.guid);
    expect(types(exportIfcSelection(options, [level, roof]).text)).toEqual([both[1]]);
    expect(types(exportIfcSelection(options, [level, floor]).text)).toEqual([both[0]]);
    // A damaged floor that the full writer drops cannot own the unqualified type key.
    const skipped = { ...floor, outline: [{ x: Infinity, y: 0 }, ...floor.outline] };
    const damaged = { ...options, model: { ...on, elements: { ...on.elements, first: skipped } } };
    const afterSkip = exportIfc(damaged);
    expect(afterSkip.report.globalIds.first).toBeUndefined();
    expect(types(afterSkip.text)).toEqual([{ ...both[1], guid: both[0]?.guid }]);
    expect(types(exportIfcSelection(damaged, [level, roof]).text)).toEqual(types(afterSkip.text));
  });

  it("keeps a later slab's replacement GlobalId when the first claimant is omitted", () => {
    const { first, second, type, level } = twoSlabs();
    const provenance = { ifcGlobalId: "0YvctVUKr0kugbFTf53O9L" };
    const on: ModelState = { ...model, connections: [], elements: {
      [level.id]: level, shared: type, second: { ...second, provenance }, first: { ...first, provenance },
    } };
    const ids = exportIfc({ model: on, project, timeStamp: TIME_STAMP }).report.globalIds;
    expect(ids.first).toBe(provenance.ifcGlobalId);
    expect(ids.second).toBeDefined();
    expect(ids.second).not.toBe(ids.first);
    const part = readStep(decode(chosen([second.id], on).bytes));
    expect(rootedEntities(part).filter((e) => e.type === "IFCSLAB").map((e) => e.globalId)).toEqual([ids.second]);
    expect(danglingReferences(part)).toEqual([]);
  });

  it("preserves a native product's generated ID when an imported slab claims it", () => {
    const { first, second, level } = twoSlabs();
    const base = { ...model, connections: [], elements: { [level.id]: level, first } };
    const native = exportIfc({ model: base, project, timeStamp: TIME_STAMP }).report.globalIds.first;
    if (!native) throw new Error("Missing first slab");
    const on = { ...base, elements: { ...base.elements, second: { ...second, provenance: { ifcGlobalId: native } } } };
    const ids = exportIfc({ model: on, project, timeStamp: TIME_STAMP }).report.globalIds;
    expect(ids.first).toBe(native);
    expect(ids.second).not.toBe(native);
    const part = readStep(decode(chosen([second.id], on).bytes));
    expect(rootedEntities(part).filter(e => e.type === "IFCSLAB").map(e => e.globalId)).toEqual([ids.second]);
  });

  it("refuses a native slab when an earlier import owns its generated GlobalId", () => {
    const { first, second, level } = twoSlabs();
    const base = { ...model, connections: [], elements: { [level.id]: level, second } };
    const ids = (on: ModelState) => exportIfc({ model: on, project, timeStamp: TIME_STAMP }).report.globalIds;
    const generated = ids(base).second;
    if (!generated) throw new Error("Missing native slab");
    const imported = { ...first, provenance: { ifcGlobalId: generated } };
    const on = { ...base, elements: { ...base.elements, first: imported } };
    const whole = ids(on);
    expect(whole.first).toBe(generated);
    expect(whole.second).toBeUndefined();

    // A failed import releases its claim, so the native slab can still be selected.
    const damaged = { ...on, elements: { ...on.elements, first: { ...imported, outline: [{ x: Infinity, y: 0 }, ...first.outline] } } };
    expect(ids(damaged).second).toBe(generated);
    const part = readStep(decode(chosen([second.id], damaged).bytes));
    expect(rootedEntities(part).filter(e => e.type === "IFCSLAB").map(e => e.globalId)).toEqual([generated]);
    expect(() => chosen([second.id], on)).toThrow(ExportTargetError);
  });

  it("releases an imported ID when the first claimant fails and is skipped", () => {
    const { first, second, level } = twoSlabs();
    const provenance = { ifcGlobalId: "0YvctVUKr0kugbFTf53O9L" };
    const on: ModelState = { ...model, connections: [], elements: {
      [level.id]: level, first: { ...first, provenance, outline: [{ x: Infinity, y: 0 }, ...first.outline] },
      second: { ...second, provenance },
    } };
    const ids = exportIfc({ model: on, project, timeStamp: TIME_STAMP }).report.globalIds;
    expect(ids.first).toBeUndefined();
    expect(ids.second).toBe(provenance.ifcGlobalId);
    const part = readStep(decode(chosen([second.id], on).bytes));
    expect(rootedEntities(part).filter((e) => e.type === "IFCSLAB").map((e) => e.globalId)).toEqual([ids.second]);
  });
});

it.each(["Level 2", "L2"])("places a legacy slab by its partition %s on the same storey as a full export", (name) => {
  const base = { version: 1, authoredRev: {} };
  const lower = { ...base, id: asElementId("L1"), kind: "level" as const, name: "Level 1", elevationMm: 0 };
  const upper = { ...lower, id: asElementId("L2"), name: "Level 2", elevationMm: 4000 };
  const slab = { ...base, id: asElementId("old"), kind: "slab" as const, thickness: 200,
    partition: { level: name, zone: "", discipline: "architecture" },
    outline: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] };
  const higher = { ...upper, id: asElementId("other"), elevationMm: 8000 };
  const on: ModelState = { ...model, connections: [], elements: { other: higher, L1: lower, L2: upper, old: slab } };
  const whole = exportIfc({ model: on, project, timeStamp: TIME_STAMP });
  const scope = { kind: "elements" as const, ids: [slab.id] };
  IFC_EXPORT_TARGET.checkSelection?.({ model: on, scope });
  const file = readIfcSource(decode(chosen([slab.id], on).bytes), { sourceId: "legacy", label: "Legacy", disciplines: ["architecture"] });
  expect(file.storeys).toMatchObject([{ sourceId: whole.report.globalIds.L2, name: "Level 2", elevationMm: 4000 }]);
  expect(file.products).toMatchObject([{
    sourceId: whole.report.globalIds.old, storeyId: whole.report.globalIds.L2,
    geometry: { bounds: { min: { z: 3800 }, max: { z: 4000 } } },
  }]);

  const direct = { ...slab, levelId: lower.id };
  const onLower = { ...on, elements: { ...on.elements, old: direct } };
  const moved = readIfcSource(decode(chosen([slab.id], onLower).bytes), { sourceId: "direct", label: "Direct", disciplines: ["architecture"] });
  expect(moved.products).toMatchObject([{ storeyId: whole.report.globalIds.L1, geometry: { bounds: { max: { z: 0 } } } }]);

  const placement = { kind: "area" as const, levelId: asElementId("gone"), vertical: "top" as const, offsetMm: 0, outline: slab.outline };
  const stale: ModelState = { ...on, elements: { ...on.elements, old: { ...slab, placement } } };
  expect(() => IFC_EXPORT_TARGET.checkSelection?.({ model: stale, scope })).toThrow(/no valid level/);
  expect(() => chosen([slab.id], stale)).toThrow(/no valid level/);
});

describe("refuses in words and writes nothing", () => {
  const refused = (ids: readonly string[], on?: ModelState) => {
    let error: unknown;
    try {
      chosen(ids, on);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ExportTargetError);
    return (error as Error).message;
  };

  it("an empty list, an unknown id, a level and a wall", () => {
    expect(refused([])).toMatch(/Select one or more slab or run segment ids for IFC\. Nothing was written\./);
    const wall = Object.values(model.elements).find((e) => e.kind === "wall")!;
    for (const bad of ["no-such-id", "L1", wall.id]) {
      expect(refused(["slab-dh-l1", bad])).toBe(`IFC can write chosen slabs and run segments only, for now. "${bad}" is not one. Nothing was written.`);
    }
  });

  it("a copy inside a repeated group", () => {
    const groupId = "grp-ifc-chosen-typical";
    const slab = model.elements["slab-dh-l1"]!;
    const group = { id: groupId, kind: "organization", entry: { type: "group", name: "Typical bay", typical: { basePoint: { x: 0, y: 0 }, copies: [{ id: "copy-1", offset: { x: 1000, y: 0 }, rotationDeg: 0 }] } } } as unknown as BimElement;
    const repeated: ModelState = { ...model, elements: { ...model.elements, [groupId]: group, [slab.id]: { ...slab, groupId } } };
    expect(refused([slab.id], repeated)).toMatch(/"slab-dh-l1" is a copy inside a repeated group\..*Nothing was written\./);
  });

  it("a chosen slab with no shape to write", () => {
    const slab = model.elements["slab-dh-l1"]!;
    const flat: ModelState = { ...model, elements: { ...model.elements, [slab.id]: { ...slab, outline: [] } as BimElement } };
    expect(refused([slab.id], flat)).toBe(`IFC could not write "slab-dh-l1". Nothing was written.`);
  });

  it("a piece with no valid level", () => {
    const seg = model.elements["show-hall-tray-s1"]!;
    const lost: ModelState = { ...model, elements: { ...model.elements, [seg.id]: { ...seg, levelId: asElementId("gone") } as BimElement } };
    expect(refused(["slab-dh-l1", seg.id], lost)).toBe(`"show-hall-tray-s1" has no valid level. Put it on a level, then export again. Nothing was written.`);
  });
});
