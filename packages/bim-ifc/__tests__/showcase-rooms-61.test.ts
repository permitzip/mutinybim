/**
 * @jest-environment node
 *
 * #61 on the Showcase (`npm run demo`): the architect's rooms Stair 1 (A-101) and Roof Mechanical (A-106) export as
 * IfcSpaces with bodies. Stair 1 rises level to level to Level 2, past the L1 ceiling datum; Roof Mechanical has no
 * storey above, so it gets 9 ft for display only and the one fallback warning. Both come back through importIfc.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, landImport, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readStep } from "../src";
import { num, ofType, ref, refs, text } from "./a13a-ifc-support";

const PROJECT = { id: "8e4b2d17-3c6a-4f95-b0d1-5a7e9c2f4b31", name: "Synthetic showcase rooms" };
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
type Room = Extract<BimElement, { kind: "room" }>;
const rooms = (m: ModelState) => Object.values(m.elements).filter((e): e is Room => e.kind === "room" && !("deleted" in e && e.deleted));
const FT = 304.8;

describe("#61: the Showcase's architect's rooms round-trip through IFC", () => {
  const model = createShowcaseDemoModel("showcase-rooms-61");
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-09T00:00:00" });
  const file = readStep(out.text);

  /** Each IfcSpace's name, its BodyHeightSource and its swept depth. */
  const written = () => {
    const sources = new Map<number, string>();
    for (const rel of ofType(file, "IFCRELDEFINESBYPROPERTIES")) {
      const pset = file.entities.get(ref(rel, 5));
      if (!pset || text(pset, 2) !== "MutinyBIM_Space") continue;
      const props = refs(pset, 4).map((id) => file.entities.get(id));
      const src = props.find((p) => text(p, 0) === "BodyHeightSource");
      const v = src?.args[2];
      if (!(v?.kind === "typed" && "value" in v.value)) continue;
      for (const id of refs(rel, 4)) sources.set(id, String(v.value.value));
    }
    return ofType(file, "IFCSPACE").map((sp) => {
      const shape = file.entities.get(ref(sp, 6));
      const rep = shape && file.entities.get(refs(shape, 2)[0] ?? -1);
      const solid = rep && file.entities.get(refs(rep, 3)[0] ?? -1);
      const depth = num(solid, 3);
      return { number: text(sp, 2), name: text(sp, 7), source: sources.get(sp.id), depth };
    });
  };

  it("writes Stair 1 level to level (12 ft to Level 2, past the ceiling datum) and Roof Mechanical at the 9 ft display height", () => {
    const spaces = written();
    expect(spaces.every((s) => s.depth !== null)).toBe(true);
    const stair = spaces.find((s) => s.number === "S1");
    const roof = spaces.find((s) => s.number === "R1");
    expect(stair).toMatchObject({ name: "Stair 1", source: "Level to level" });
    expect(stair!.depth).toBeCloseTo(12 * FT, 0);
    expect(roof).toMatchObject({ name: "Roof Mechanical", source: "Assumed 9 ft, display only" });
    expect(roof!.depth).toBeCloseTo(9 * FT, 1);
    const sources = new Set(spaces.map((s) => s.source));
    expect(sources).toEqual(new Set(["Stated ceiling height", "Level to level", "Assumed 9 ft, display only"]));
  });

  it("names only Roof Mechanical in the one 9 ft fallback warning", () => {
    const warnings = out.report.warnings.filter((w) => /assumed 9 ft/.test(w));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^1 room or space \(rm-roof-mech\) had no ceiling height and no level above/);
  });

  it("brings both rooms back with their numbers, names and net areas (the duct shaft stays open)", () => {
    const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture"] });
    const landed = rooms(landImport(emptyModel(), back.records).model);
    const shape = (rs: readonly Room[]) => rs.map((r) => ({ number: r.number, name: r.name, area: Math.round(r.areaSqM * 10) / 10 })).sort((a, b) => a.number.localeCompare(b.number));
    expect(shape(rooms(model))).toEqual([
      { number: "R1", name: "Roof Mechanical", area: Math.round((76 * FT * FT) / 1e5) / 10 },
      { number: "S1", name: "Stair 1", area: expect.any(Number) },
    ]);
    expect(shape(landed)).toEqual(shape(rooms(model)));
  });
});
